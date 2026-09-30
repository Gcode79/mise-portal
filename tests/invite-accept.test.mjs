// tests/invite-accept.test.mjs
//
// acceptInvite RPC semantics + loadProjectForUser member fallback.
// Uses in-memory fakes — no database. Run with: npm test
//
// acceptInvite delegates the member insert + guarded capacity claim to the
// public.accept_project_invite RPC (migration 022) in ONE transaction, so
// these tests assert the JS contract around it: correct pin arguments,
// already-member fast path, fail-closed pre-checks, and the single
// transparent retry on a contention pin miss. The transactionality itself
// (crash-safety, concurrent capacity) is proven by
// tests/harness-022-accept-invite.sql against real PostgreSQL.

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
 * Fake admin client. `from()` covers the already-member pre-check and the
 * retry re-read; `rpc()` simulates the accept_project_invite RPC.
 *
 * rpcBehavior:
 *   'ok'               -> [{ joined: true, already_member: false }]
 *   'already-member'   -> [{ joined: false, already_member: true }]
 *   'not-usable'       -> P0001 invite_not_usable, every call
 *   'not-usable-then-ok' -> first call P0001, retry succeeds
 *   'db-down'          -> non-P0001 transport error
 */
function makeAdmin({ isMember = false, memberProject = null, rpcBehavior = 'ok', freshInvite = null } = {}) {
	const calls = [];
	const rpcCalls = [];
	const table = (name) => {
		const c = { _name: name };
		c.select = (...a) => (calls.push([name, 'select', a]), c);
		c.eq = (k, v) => (calls.push([name, 'eq', k, v]), c);
		c.maybeSingle = async () => {
			calls.push([name, 'maybeSingle']);
			if (name === 'project_members') return { data: isMember ? { project_id: 'proj-1' } : null, error: null };
			if (name === 'project_invites') return { data: freshInvite, error: null };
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
	const rpc = async (fn, args) => {
		rpcCalls.push({ fn, args });
		if (fn !== 'accept_project_invite') return { data: null, error: { message: 'unknown function', code: '42883' } };
		if (rpcBehavior === 'ok') return { data: [{ joined: true, already_member: false }], error: null };
		if (rpcBehavior === 'already-member') return { data: [{ joined: false, already_member: true }], error: null };
		if (rpcBehavior === 'not-usable') return { data: null, error: { message: 'invite_not_usable', code: 'P0001' } };
		if (rpcBehavior === 'not-usable-then-ok') {
			if (rpcCalls.length === 1) return { data: null, error: { message: 'invite_not_usable', code: 'P0001' } };
			return { data: [{ joined: true, already_member: false }], error: null };
		}
		if (rpcBehavior === 'db-down') return { data: null, error: { message: 'connection refused', code: '08006' } };
		throw new Error(`unknown rpcBehavior ${rpcBehavior}`);
	};
	return { from: table, rpc, calls, rpcCalls };
}

describe('acceptInvite RPC contract', () => {
	it('happy path calls the RPC with the guarded pin and joins', async () => {
		const admin = makeAdmin();
		const res = await acceptInvite(admin, INVITE(), USER);
		assert.deepEqual(res, { joined: true, alreadyMember: false });
		assert.equal(admin.rpcCalls.length, 1);
		const { fn, args } = admin.rpcCalls[0];
		assert.equal(fn, 'accept_project_invite');
		// N5 claim-guard assertion: the capacity pin comes from the invite
		// read, so a concurrent accept that moved `uses` cannot be clobbered.
		assert.deepEqual(args, {
			p_invite_id: 'inv-1',
			p_project_id: 'proj-1',
			p_user_id: 'user-1',
			p_email: 'Client@Example.com',
			p_claimed_uses: 0
		});
		// No direct table writes: the claim and the member insert both live
		// inside the RPC transaction.
		assert.equal(admin.calls.filter(([, op]) => op === 'update' || op === 'upsert').length, 0);
	});

	it('already-member short-circuits without calling the RPC', async () => {
		const admin = makeAdmin({ isMember: true });
		const res = await acceptInvite(admin, INVITE(), USER);
		assert.deepEqual(res, { joined: false, alreadyMember: true });
		assert.equal(admin.rpcCalls.length, 0);
	});

	it('expired invite throws before the RPC', async () => {
		const admin = makeAdmin();
		const expired = { ...INVITE(), expires_at: new Date(Date.now() - 1000).toISOString() };
		await assert.rejects(() => acceptInvite(admin, expired, USER), /no longer valid/);
		assert.equal(admin.rpcCalls.length, 0);
	});

	it('revoked invite throws before the RPC', async () => {
		const admin = makeAdmin();
		const revoked = { ...INVITE(), revoked_at: new Date().toISOString() };
		await assert.rejects(() => acceptInvite(admin, revoked, USER), /no longer valid/);
		assert.equal(admin.rpcCalls.length, 0);
	});

	it('RPC already_member race returns alreadyMember without error', async () => {
		// The JS pre-check passed, but a concurrent join won the race inside
		// the transaction: ON CONFLICT DO NOTHING -> (false, true).
		const admin = makeAdmin({ rpcBehavior: 'already-member' });
		const res = await acceptInvite(admin, INVITE(), USER);
		assert.deepEqual(res, { joined: false, alreadyMember: true });
	});

	it('pin miss retries once with a fresh pin', async () => {
		// A concurrent accept moved uses 0 -> 1 between our read and the
		// RPC call. The retry re-reads and re-pins transparently.
		const fresh = { ...INVITE(), uses: 1 };
		const admin = makeAdmin({ rpcBehavior: 'not-usable-then-ok', freshInvite: fresh });
		const res = await acceptInvite(admin, INVITE(), USER);
		assert.deepEqual(res, { joined: true, alreadyMember: false });
		assert.equal(admin.rpcCalls.length, 2);
		assert.equal(admin.rpcCalls[0].args.p_claimed_uses, 0);
		assert.equal(admin.rpcCalls[1].args.p_claimed_uses, 1);
	});

	it('pin miss with a dead invite on re-read throws no-longer-valid', async () => {
		const dead = { ...INVITE(), revoked_at: new Date().toISOString(), uses: 3 };
		const admin = makeAdmin({ rpcBehavior: 'not-usable', freshInvite: dead });
		await assert.rejects(() => acceptInvite(admin, INVITE(), USER), /no longer valid/);
		assert.equal(admin.rpcCalls.length, 1, 'no second RPC after a dead re-read');
	});

	it('non-usability RPC errors propagate unwrapped', async () => {
		const admin = makeAdmin({ rpcBehavior: 'db-down' });
		await assert.rejects(() => acceptInvite(admin, INVITE(), USER), /connection refused/);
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
		const proxied = { from: (...a) => (adminTouched = true, admin.from(...a)), rpc: admin.rpc, calls: admin.calls };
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
		const proxied = { from: (...a) => (adminTouched = true, admin.from(...a)), rpc: admin.rpc, calls: admin.calls };
		const { project } = await loadProjectForUser(userClientMiss(), null, 'proj-1', proxied);
		assert.equal(project, null);
		assert.equal(adminTouched, false);
	});
});
