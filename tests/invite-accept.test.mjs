// tests/invite-accept.test.mjs
//
// acceptInvite claim/release semantics + loadProjectForUser member fallback.
// Uses in-memory fake PostgREST chains — no database. Run with: npm test

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { acceptInvite } from '../src/lib/invites.js';
import { loadProjectForUser } from '../src/lib/vault.js';

const INVITE = () => ({
	id: 'inv-1',
	project_id: 'proj-1',
	expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
	revoked_at: null,
	uses: 0,
	max_uses: 5
});
const USER = { id: 'user-1', email: 'Client@Example.com' };

/**
 * Minimal chainable fake of the supabase-js query builder. Only the methods
 * acceptInvite / loadProjectForUser call are implemented; awaiting a chain
 * that never reached a terminal method resolves to the chain itself (the
 * release update path), matching `const { error } = await chain`.
 */
function makeAdmin({ isMember = false, claimSucceeds = true, upsertError = null, memberProject = null } = {}) {
	const calls = [];
	const table = (name) => {
		const c = { _name: name, _patch: null };
		c.select = (...a) => (calls.push([name, 'select', a]), c);
		c.eq = (k, v) => (calls.push([name, 'eq', k, v]), c);
		c.is = (k, v) => (calls.push([name, 'is', k, v]), c);
		c.or = (f) => (calls.push([name, 'or', f]), c);
		c.update = (patch) => (calls.push([name, 'update', { ...patch }]), (c._patch = patch), c);
		c.upsert = async (row, opts) => (calls.push([name, 'upsert', row, opts]), { error: upsertError });
		c.delete = () => (calls.push([name, 'delete']), c);
		c.maybeSingle = async () => {
			calls.push([name, 'maybeSingle']);
			if (name === 'project_members') return { data: isMember ? { project_id: 'proj-1' } : null, error: null };
			if (name === 'project_invites') return { data: claimSucceeds ? { id: 'inv-1' } : null, error: null };
			if (name === 'projects') return { data: memberProject, error: null };
			return { data: null, error: null };
		};
		c.single = async () => {
			calls.push([name, 'single']);
			if (name === 'projects') return { data: memberProject, error: memberProject ? null : { message: 'no rows' } };
			return { data: null, error: { message: 'no rows' } };
		};
		return c;
	};
	return { from: table, calls };
}

const updatesFor = (calls, table) =>
	calls.filter(([t, op]) => t === table && op === 'update').map(([, , patch]) => patch);
const eqFiltersFor = (calls, table, opIndex = 0) =>
	calls.filter(([t, op]) => t === table && op === 'eq');

describe('acceptInvite claim/release', () => {
	it('happy path claims exactly one use and joins', async () => {
		const admin = makeAdmin();
		const res = await acceptInvite(admin, INVITE(), USER);
		assert.deepEqual(res, { joined: true, alreadyMember: false });
		assert.deepEqual(updatesFor(admin.calls, 'project_invites'), [{ uses: 1 }]);
		const upsert = admin.calls.find(([t, op]) => t === 'project_members' && op === 'upsert');
		assert.ok(upsert, 'membership upsert ran');
		assert.equal(upsert[2].user_id, 'user-1');
	});

	it('already-member short-circuits without burning a use', async () => {
		const admin = makeAdmin({ isMember: true });
		const res = await acceptInvite(admin, INVITE(), USER);
		assert.deepEqual(res, { joined: false, alreadyMember: true });
		assert.equal(updatesFor(admin.calls, 'project_invites').length, 0);
	});

	it('expired invite throws before any write', async () => {
		const admin = makeAdmin();
		const expired = { ...INVITE(), expires_at: new Date(Date.now() - 1000).toISOString() };
		await assert.rejects(() => acceptInvite(admin, expired, USER), /no longer valid/);
		assert.equal(updatesFor(admin.calls, 'project_invites').length, 0);
		assert.equal(admin.calls.filter(([t, op]) => t === 'project_members' && op === 'upsert').length, 0);
	});

	it('a failed member insert releases the claimed use (guarded decrement)', async () => {
		const admin = makeAdmin({ upsertError: { message: 'db exploded' } });
		await assert.rejects(() => acceptInvite(admin, INVITE(), USER), /member insert failed/);
		const updates = updatesFor(admin.calls, 'project_invites');
		assert.deepEqual(updates, [{ uses: 1 }, { uses: 0 }]);
		// The release is guarded: it only decrements when uses is still
		// exactly what this accept claimed (no concurrent claim moved it).
		const eqs = eqFiltersFor(admin.calls, 'project_invites');
		const releaseGuard = eqs.filter(([, , k, v]) => k === 'uses' && v === 1);
		assert.ok(releaseGuard.length >= 1, 'release update carries .eq(uses, claimedUses)');
	});

	it('a lost claim race throws without touching membership', async () => {
		const admin = makeAdmin({ claimSucceeds: false });
		await assert.rejects(() => acceptInvite(admin, INVITE(), USER), /no longer valid/);
		assert.equal(admin.calls.filter(([t, op]) => t === 'project_members' && op === 'upsert').length, 0);
	});
});

describe('loadProjectForUser member fallback', () => {
	const userClientHit = () => ({
		from: () => ({
			select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'proj-1' }, error: null }) }) })
		})
	});
	const userClientMiss = () => ({
		from: () => ({
			select: () => ({ eq: () => ({ single: async () => ({ data: null, error: { message: 'no rows' } }) }) })
		})
	});

	it('user-scoped hit returns the project without touching the admin client', async () => {
		let adminTouched = false;
		const admin = makeAdmin();
		const proxied = { from: (...a) => (adminTouched = true, admin.from(...a)), calls: admin.calls };
		const { project, viaMemberFallback } = await loadProjectForUser(userClientHit(), USER, 'proj-1', proxied);
		assert.equal(project.id, 'proj-1');
		assert.equal(viaMemberFallback, false);
		assert.equal(adminTouched, false);
	});

	it('member fallback serves a verified member through the admin client', async () => {
		const admin = makeAdmin({ isMember: true, memberProject: { id: 'proj-1', project_name: 'X' } });
		const { project, viaMemberFallback } = await loadProjectForUser(userClientMiss(), USER, 'proj-1', admin);
		assert.equal(project.project_name, 'X');
		assert.equal(viaMemberFallback, true);
		// Membership was verified for THIS (project_id, user_id) pair.
		const eqs = admin.calls.filter(([t, op, k, v]) => t === 'project_members' && op === 'eq');
		assert.ok(eqs.some(([, , k, v]) => k === 'project_id' && v === 'proj-1'));
		assert.ok(eqs.some(([, , k, v]) => k === 'user_id' && v === 'user-1'));
	});

	it('non-members still get null (no information leak)', async () => {
		const admin = makeAdmin({ isMember: false });
		const { project, viaMemberFallback } = await loadProjectForUser(userClientMiss(), USER, 'proj-1', admin);
		assert.equal(project, null);
		assert.equal(viaMemberFallback, false);
	});

	it('anonymous users never reach the admin client', async () => {
		let adminTouched = false;
		const admin = makeAdmin();
		const proxied = { from: (...a) => (adminTouched = true, admin.from(...a)), calls: admin.calls };
		const { project } = await loadProjectForUser(userClientMiss(), null, 'proj-1', proxied);
		assert.equal(project, null);
		assert.equal(adminTouched, false);
	});
});
