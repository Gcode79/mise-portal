// tests/w2-4-support-access.test.mjs
//
// W2-4 + W2-4b (Ruling 2 + Architecture Addendum, B1–B3, 2026-10-29):
// studio-visible support access and the admin action audit log.
//   - users.allow_support_access defaults FALSE (opt-in; B2).
//   - Entry writes a support_sessions row (~30 min, reason >= 10 chars
//     server-side; B3) — the live row unlocks the read-only guard.
//   - canAccessProject: admin's own projects unchanged (mode A); a
//     foreign studio's project needs toggle + live session, and the
//     verdict is supportView (read-only). canManageVault vetoes it.
//   - hooks.server.js refuses every non-GET on project-keyed routes
//     while a session is live, with the exact B1 string.
//   - The studio's /settings security panel carries the toggle + the
//     Support Access Log (verbatim empty state).
//   - W2-4b: admin mutations on admin surfaces write admin_actions;
//     /admin renders the recent list.
//   - Rider (W1-4 parked observation): a failed vault load renders a
//     distinct could-not-load state in the vault tab, never the
//     empty-vault copy.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
	validateSupportReason,
	isSessionLive,
	supportSessionDurationLabel,
	SUPPORT_SESSION_MINUTES,
	SUPPORT_REASON_MIN
} from '../src/lib/supportAccess.js';
import { canManageVault } from '../src/lib/vault.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('reason + session rules (pure)', () => {
	it('the window and the reason floor are the ruled values', () => {
		assert.equal(SUPPORT_SESSION_MINUTES, 30);
		assert.equal(SUPPORT_REASON_MIN, 10);
	});
	it('reason validation: trims, enforces the floor, rejects non-strings', () => {
		assert.deepEqual(validateSupportReason('  ticket 4412 — files missing  '), {
			ok: true,
			reason: 'ticket 4412 — files missing'
		});
		assert.equal(validateSupportReason('short').ok, false);
		assert.equal(validateSupportReason('').ok, false);
		assert.equal(validateSupportReason(null).ok, false);
		assert.equal(validateSupportReason(123456789012).ok, false);
	});
	it('liveness: ended or expired sessions are not live', () => {
		const now = new Date('2026-10-30T12:00:00Z');
		assert.equal(isSessionLive({ ended_at: null, expires_at: '2026-10-30T12:30:00Z' }, now), true);
		assert.equal(isSessionLive({ ended_at: '2026-10-30T12:05:00Z', expires_at: '2026-10-30T12:30:00Z' }, now), false);
		assert.equal(isSessionLive({ ended_at: null, expires_at: '2026-10-30T11:59:00Z' }, now), false);
		assert.equal(isSessionLive(null, now), false);
	});
	it('duration labels: in progress / expired / minutes', () => {
		const now = new Date('2026-10-30T12:10:00Z');
		assert.equal(
			supportSessionDurationLabel({ started_at: '2026-10-30T12:00:00Z', expires_at: '2026-10-30T12:30:00Z', ended_at: null }, now),
			'In progress'
		);
		assert.equal(
			supportSessionDurationLabel({ started_at: '2026-10-30T11:00:00Z', expires_at: '2026-10-30T11:30:00Z', ended_at: null }, now),
			'Expired'
		);
		assert.equal(
			supportSessionDurationLabel({ started_at: '2026-10-30T11:00:00Z', expires_at: '2026-10-30T11:30:00Z', ended_at: '2026-10-30T11:17:00Z' }, now),
			'17 min'
		);
	});
	it('canManageVault vetoes a support verdict, admits owner legs', () => {
		assert.equal(canManageVault({ allowed: true, role: 'admin', supportView: true }), false);
		assert.equal(canManageVault({ allowed: true, role: 'admin' }), true);
		assert.equal(canManageVault({ allowed: true, role: 'agency' }), true);
		assert.equal(canManageVault({ allowed: true, role: 'client' }), false);
	});
});

describe('migration 060', () => {
	const sql = read('../migrations/060_support_access.sql');
	it('the toggle defaults FALSE (B2) and both tables exist, server-only', () => {
		assert.match(sql, /allow_support_access boolean not null default false/);
		assert.match(sql, /create table if not exists public\.support_sessions/);
		assert.match(sql, /create table if not exists public\.admin_actions/);
		assert.match(sql, /alter table public\.support_sessions enable row level security/);
		assert.match(sql, /alter table public\.admin_actions enable row level security/);
		assert.match(sql, /revoke all on table public\.support_sessions from anon, authenticated/);
	});
	it('signup never writes the toggle (the default is the enforcement)', () => {
		assert.ok(!read('../src/routes/signup/+page.server.js').includes('allow_support_access'));
	});
});

describe('the guard wiring', () => {
	it('canAccessProject: support leg checks toggle + live session; own projects stay mode A', () => {
		const vault = read('../src/lib/vault.js');
		assert.match(vault, /project\.agency_id === user\.id\) return \{ allowed: true, role, reason: 'admin' \}/);
		assert.match(vault, /supportGate: \{ agencyId: project\.agency_id, studioName, toggleOn: false \}/);
		assert.match(vault, /supportGate: \{ agencyId: project\.agency_id, studioName, toggleOn: true \}/);
		assert.match(vault, /supportView: true/);
		assert.match(vault, /findActiveSupportSession\(admin, user\.id, project\.agency_id\)/);
	});
	it('hooks refuses mutations under a live session with the exact B1 string, Enter/Exit exempt', () => {
		const hooks = read('../src/hooks.server.js');
		assert.match(hooks, /SUPPORT_VIEW_BLOCK_REASON/);
		// Updated 2026-11-04 (audit remediation): the decision moved
		// into supportAccess.js as a dependency-injected function and
		// the hook delegates to it and returns its refusal before
		// downstream handling — this pin previously required the
		// predicate and the session query to sit inline in the hook,
		// which is the arrangement the review replaced with executable
		// hook-level tests (tests/support-view-action.test.mjs invokes
		// the actual hook through its createHandle factory).
		assert.match(hooks, /evaluateSupportViewMutationBlock\(/);
		assert.match(hooks, /if \(supportBlock\) return supportBlock;/);
		const access = read('../src/lib/supportAccess.js');
		assert.match(access, /name === 'enterSupportView' \|\| name === 'exitSupportView'/);
		assert.match(access, /from\('support_sessions'\)/);
		assert.match(access, /status: 403/);
	});
	it('project page: gate renders no data, banner carries the ruled text, actions exist', () => {
		const server = read('../src/routes/project/[id]/+page.server.js');
		assert.match(server, /if \(access\.supportGate\)/);
		assert.match(server, /enterSupportView: async/);
		assert.match(server, /exitSupportView: async/);
		const page = read('../src/routes/project/[id]/+page.svelte');
		assert.match(page, /Viewing \{data\.supportStudioName\} · Read-Only Support Session/);
		assert.match(page, /action="\?\/exitSupportView"/);
		assert.match(page, /Enter Support View/);
	});
});

describe('studio side — settings toggle + log', () => {
	it('the toggle action writes the user row; the log renders the verbatim empty state', () => {
		const server = read('../src/routes/settings/+page.server.js');
		assert.match(server, /updateSupportAccess: async/);
		assert.match(server, /update\(\{ allow_support_access: allowed \}\)/);
		const page = read('../src/routes/settings/+page.svelte');
		assert.match(page, />Allow Mise Support access</);
		assert.match(page, /<p>Zero support access sessions recorded\.<\/p>/);
		assert.match(page, /<th>Timestamp<\/th><th>Actor<\/th><th>Reason \/ Ticket ID<\/th><th>Duration<\/th>/);
	});
});

describe('W2-4b — audit writes + the /admin view', () => {
	it('flag flips, partner payouts, account actions, provisioning, reconcile all log', () => {
		assert.match(read('../src/routes/admin/flags/+page.server.js'), /logAdminAction\(admin, \{/);
		assert.match(read('../src/routes/admin/partners/+page.server.js'), /logAdminAction\(admin, \{/);
		const admin = read('../src/routes/admin/+page.server.js');
		for (const label of ['Project provisioned', 'Reconcile run', 'Account soft-deleted', 'Account restored', 'Account purged']) {
			assert.ok(admin.includes(`action: '${label}'`), label);
		}
		assert.match(admin, /from\('admin_actions'\)/);
		const page = read('../src/routes/admin/+page.svelte');
		assert.match(page, /<h3 class="table-title">Admin actions<\/h3>/);
		assert.match(page, /Enter Support View/);
	});
});

describe('rider — the vault could-not-load state (vault tab)', () => {
	it('the load flags a failed vault query and the tab renders the distinct state', () => {
		const server = read('../src/routes/project/[id]/+page.server.js');
		assert.match(server, /vaultLoadFailed = true;/);
		assert.match(server, /vaultLoadFailed,/);
		const page = read('../src/routes/project/[id]/+page.svelte');
		assert.match(page, /The vault could not load just now — this is not an empty vault\. Reload the page to try again\./);
	});
});
