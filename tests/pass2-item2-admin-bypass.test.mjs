// tests/pass2-item2-admin-bypass.test.mjs
//
// Pass 2 Item 2 remediation regression net (2026-11-07): the admin /
// support-boundary bypass. Policy under test (accepted proposal):
// support sessions NEVER authorize writes — cross-studio admin
// mutations are denied regardless of session state; permitted support
// reads require studio opt-in AND a live session at decision time;
// operations on the admin's own workspace are preserved.
//
// Layers: (1) the predicate matrix over verdict shapes; (2) EXECUTED
// canAccessProject verdicts against a fake user-scoped client;
// (3) the three boundary cases — session expiry, opt-in revoked
// mid-session, admin's own workspace; (4) a source-shape net over every
// instance file: no admin-always gate remains, and every instance
// decides through the verdict machinery.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { canAccessProject, canManageVault, canWriteProject } from '../src/lib/vault.js';
import { canRunDestructiveControls } from '../src/lib/projectGuards.js';
import { isSessionLive } from '../src/lib/supportAccess.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const ADMIN = 'aaaaaaaa-0000-0000-0000-00000000000a';
const STUDIO = 'bbbbbbbb-0000-0000-0000-00000000000b';
const OTHER = 'cccccccc-0000-0000-0000-00000000000c';
const projectOf = (agencyId) => ({ id: 'proj-1', agency_id: agencyId, client_email: 'client@example.com' });

// Fake user-scoped supabase: serves the users.role lookup getUserRole needs.
function fakeSupabase(roleById) {
	return {
		from(table) {
			assert.equal(table, 'users');
			return {
				select: () => ({
					eq: () => ({
						maybeSingle: async () => ({ data: { role: roleById }, error: null })
					})
				})
			};
		}
	};
}

describe('predicate matrix over verdict shapes', () => {
	const shapes = {
		'admin, own workspace': { allowed: true, role: 'admin' },
		'admin, support view (live session)': { allowed: true, role: 'admin', supportView: true },
		'admin, cross-studio refused': { allowed: false, role: 'admin', reason: 'support session required' },
		'agency, owning': { allowed: true, role: 'agency' },
		'client leg': { allowed: true, role: 'client' },
		'refused': { allowed: false, role: null, reason: 'not entitled to this project' }
	};
	it('writes: only owner-side verdicts pass; support view never writes', () => {
		assert.equal(canWriteProject(shapes['admin, own workspace']), true);
		assert.equal(canWriteProject(shapes['admin, support view (live session)']), false);
		assert.equal(canWriteProject(shapes['admin, cross-studio refused']), false);
		assert.equal(canWriteProject(shapes['agency, owning']), true);
		assert.equal(canWriteProject(shapes['client leg']), false);
		assert.equal(canWriteProject(shapes['refused']), false);
	});
	it('canWriteProject matches the canManageVault shape verdict-for-verdict', () => {
		for (const v of Object.values(shapes)) assert.equal(canWriteProject(v), canManageVault(v));
	});
	it('destructive controls: agency match only, for every role', () => {
		assert.equal(canRunDestructiveControls(ADMIN, projectOf(ADMIN)), true);
		assert.equal(canRunDestructiveControls(ADMIN, projectOf(STUDIO)), false);
		assert.equal(canRunDestructiveControls(STUDIO, projectOf(STUDIO)), true);
		assert.equal(canRunDestructiveControls(OTHER, projectOf(STUDIO)), false);
	});
});

describe('executed verdicts (fake user-scoped client)', () => {
	it("admin's own workspace: allowed, writes + destructive preserved", async () => {
		const access = await canAccessProject(fakeSupabase('admin'), { id: ADMIN, email: 'a@x.io' }, projectOf(ADMIN));
		assert.equal(access.allowed, true);
		assert.equal(access.role, 'admin');
		assert.equal(access.supportView, undefined);
		assert.equal(canWriteProject(access), true);
		assert.equal(canRunDestructiveControls(ADMIN, projectOf(ADMIN)), true);
	});
	it('owning agency: allowed, writes preserved', async () => {
		const access = await canAccessProject(fakeSupabase('agency'), { id: STUDIO, email: 's@x.io' }, projectOf(STUDIO));
		assert.equal(access.allowed, true);
		assert.equal(canWriteProject(access), true);
	});
	it('non-owning agency: refused outright', async () => {
		const access = await canAccessProject(fakeSupabase('agency'), { id: OTHER, email: 'o@x.io' }, projectOf(STUDIO));
		assert.equal(access.allowed, false);
		assert.equal(canWriteProject(access), false);
	});
	it('client leg: reads allowed, writes refused', async () => {
		const access = await canAccessProject(fakeSupabase('client'), { id: OTHER, email: 'Client@Example.com' }, projectOf(STUDIO));
		assert.equal(access.allowed, true);
		assert.equal(access.role, 'client');
		assert.equal(canWriteProject(access), false);
	});
	it('cross-studio admin WITH opt-in + live session (injected fake admin client): supportView verdict — reads allowed, writes refused', async () => {
		// The support-view branch itself, exercised end-to-end through
		// canAccessProject with the admin client INJECTED (the seam
		// loadProjectForUser already uses): the fake returns opt-in ON and
		// one live session row. This replaces an earlier form of this test
		// that passed only because the real admin client could not be
		// constructed in the test environment — a weak reason that never
		// reached this branch (director's disposition, 2026-11-07).
		const liveSession = {
			id: 'sess-1', agency_id: STUDIO, admin_user_id: ADMIN, reason: 'ticket 4412',
			started_at: '2026-11-07T11:50:00Z', expires_at: '2026-11-07T12:20:00Z', ended_at: null
		};
		const chain = (result) => {
			const c = {
				select: () => c, eq: () => c, is: () => c, gt: () => c, order: () => c, limit: () => c,
				maybeSingle: async () => result.single,
				then: (resolve) => resolve(result.list)
			};
			return c;
		};
		const fakeAdmin = {
			from(table) {
				if (table === 'users') return chain({ single: { data: { allow_support_access: true, studio_name: 'Studio B', email: 's@x.io' } } });
				if (table === 'support_sessions') return chain({ list: { data: [liveSession] } });
				if (table === 'project_members') return chain({ single: { data: null } });
				throw new Error('unexpected table ' + table);
			}
		};
		const access = await canAccessProject(fakeSupabase('admin'), { id: ADMIN, email: 'a@x.io' }, projectOf(STUDIO), fakeAdmin);
		assert.equal(access.allowed, true);
		assert.equal(access.role, 'admin');
		assert.equal(access.supportView, true);
		assert.equal(access.supportSession?.id, 'sess-1');
		// The policy: a live support session authorizes READS only.
		assert.equal(canWriteProject(access), false);
		assert.equal(canManageVault(access), false);
		assert.equal(canRunDestructiveControls(ADMIN, projectOf(STUDIO)), false);
	});
	it('cross-studio admin when the support check itself cannot run: fails closed (a distinct, weaker property — kept for what it is)', async () => {
		// No injection: the real admin client cannot be constructed in this
		// environment, the check throws, and the verdict is a refusal. This
		// evidences fail-closed behavior ONLY; the support-view branch is
		// evidenced by the injected test above, not by this one.
		const access = await canAccessProject(fakeSupabase('admin'), { id: ADMIN, email: 'a@x.io' }, projectOf(STUDIO));
		assert.equal(access.allowed, false);
		assert.equal(canWriteProject(access), false);
	});
});

describe('boundary cases', () => {
	it('session expiry mid-work: liveness is evaluated at decision time and an expired/ended session is not live', () => {
		const now = new Date('2026-11-07T12:10:00Z');
		assert.equal(isSessionLive({ ended_at: null, expires_at: '2026-11-07T12:05:00Z' }, now), false);
		assert.equal(isSessionLive({ ended_at: '2026-11-07T12:01:00Z', expires_at: '2026-11-07T12:30:00Z' }, now), false);
		// The live-session lookup filters expiry + end in its own query, so
		// a session that lapses between page load and action yields no
		// session at the action's own verdict call.
		const src = read('../src/lib/supportAccess.js');
		assert.match(src, /\.is\('ended_at', null\)/);
		assert.match(src, /\.gt\('expires_at', new Date\(\)\.toISOString\(\)\)/);
	});
	it('opt-in revoked mid-session: the verdict re-reads the toggle on every call', () => {
		const vault = read('../src/lib/vault.js');
		// canAccessProject's admin leg selects allow_support_access from the
		// studio's CURRENT row inside the per-request verdict — a revocation
		// takes effect on the very next decision, session or not.
		assert.match(vault, /\.select\('allow_support_access, studio_name, email'\)/);
		assert.match(vault, /if \(!studio\?\.allow_support_access\)/);
		// And the refusal shape it produces admits nothing:
		const revoked = { allowed: false, role: 'admin', reason: 'support access off' };
		assert.equal(canWriteProject(revoked), false);
		assert.equal(canManageVault(revoked), false);
	});
	it("admin's own workspace: preserved end-to-end (verdict -> write + destructive)", async () => {
		const access = await canAccessProject(fakeSupabase('admin'), { id: ADMIN, email: 'a@x.io' }, projectOf(ADMIN));
		assert.equal(access.allowed, true);
		assert.equal(canWriteProject(access), true);
		assert.equal(canRunDestructiveControls(ADMIN, projectOf(ADMIN)), true);
	});
});

describe('source-shape net: every accepted instance decides through the verdict', () => {
	const files = {
		'invites API': '../src/routes/api/projects/[id]/invites/+server.js',
		'members API': '../src/routes/api/projects/[id]/members/[userId]/+server.js',
		'contracts API': '../src/routes/api/projects/[projectId]/contracts/+server.js',
		'contract send': '../src/routes/api/projects/[projectId]/contracts/[contractId]/send/+server.js',
		'contract void': '../src/routes/api/projects/[projectId]/contracts/[contractId]/void/+server.js',
		'messages API': '../src/routes/api/projects/[id]/messages/+server.js',
		'messages read': '../src/routes/api/projects/[id]/messages/read/+server.js',
		'transcript API': '../src/routes/api/projects/[id]/transcript/+server.js',
		'certificate page': '../src/routes/project/[id]/certificate/[contractId]/+page.server.js',
		'certificate pdf': '../src/routes/project/[id]/certificate/[contractId]/pdf/+server.js',
		'project page': '../src/routes/project/[id]/+page.server.js',
		'retired dashboard': '../src/routes/dashboard/[id]/+page.server.js',
		'retired settings': '../src/routes/dashboard/[id]/settings/+page.server.js'
	};
	it('no admin-always gate survives in any instance file', () => {
		for (const [name, path] of Object.entries(files)) {
			const src = read(path);
			assert.doesNotMatch(src, /role === ROLE_ADMIN\) return true/, `${name}: admin-always return`);
			assert.doesNotMatch(src, /if \(role === ROLE_ADMIN\) return;/, `${name}: admin-always early return`);
			assert.doesNotMatch(src, /role === ROLE_ADMIN \|\| \(role === ROLE_AGENCY/, `${name}: inline admin-always test`);
			assert.doesNotMatch(src, /async function p1IsOwner/, `${name}: legacy owner gate`);
			assert.doesNotMatch(src, /async function ownProject/, `${name}: hand-rolled ownProject`);
		}
	});
	it('each instance file references its verdict gate', () => {
		const expect = {
			'invites API': /projectGate\(locals, params\.id, (false|true)\)/,
			'members API': /canRunDestructiveControls\(user\.id, project\)/,
			'contracts API': /projectGate\(locals, params\.projectId, (false|true)\)/,
			'contract send': /projectGate\(locals, params\.projectId, true\)/,
			'contract void': /projectGate\(locals, params\.projectId, true\)/,
			'messages API': /canAccessProject\(locals\.supabase, locals\.user, project\)/,
			'messages read': /canAccessProject\(locals\.supabase, locals\.user, project\)/,
			'transcript API': /canAccessProject\(locals\.supabase, locals\.user, project\)/,
			'certificate page': /canAccessProject\(locals\.supabase, locals\.user, project\)/,
			'certificate pdf': /canAccessProject\(locals\.supabase, locals\.user, project\)/,
			'project page': /p1CanManage\(supabase, locals\.user, project\)/,
			'retired dashboard': /project\?\.agency_id === locals\.user\?\.\id/,
			'retired settings': /project\?\.agency_id === user\?\.\id/
		};
		for (const [name, path] of Object.entries(files)) {
			assert.match(read(path), expect[name], `${name}: verdict gate present`);
		}
	});
	it('the certificate PDF persists only for the owning-studio side', () => {
		const src = read(files['certificate pdf']);
		assert.match(src, /const mayPersist = canWriteProject\(access\) && project\.agency_id === locals\.user\?\.\id;/);
		assert.match(src, /if \(mayPersist\) \{/);
	});
	it('the retired dashboard keeps its actions (denial, not removal)', () => {
		const src = read(files['retired dashboard']);
		for (const name of ['upload', 'download', 'addMilestone', 'permanentDeleteFile', 'suspendClient', 'resendInvoice', 'voidInvoice']) {
			assert.match(src, new RegExp(`${name}: async`), `${name} still present`);
		}
	});
});
