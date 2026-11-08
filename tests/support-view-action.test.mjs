// Support-view boundary (audit fix 2026-11-04; hook-level tests added
// on the changes-requested review, 2026-11-04).
//
// Two layers, both executable:
//   1. The dispatch predicate in supportAccess.js — SvelteKit
//      dispatches the FIRST '/'-prefixed query key, so the exemption
//      must judge that key alone. The previous predicate exempted a
//      request when an enter/exit key appeared ANYWHERE in the query
//      string — reproduced bypass: ?/deleteFile&/exitSupportView
//      dispatched deleteFile while the block stood down.
//   2. The ACTUAL request hook: tests below invoke the production
//      `handle` from src/hooks.server.js, built by its createHandle
//      dependency-injection factory with mocked Supabase/auth/admin
//      dependencies and a spy for `resolve`. Blocked cases assert the
//      403 status, the exact locked refusal string, and that `resolve`
//      (downstream handling) was never called. This is mocked
//      hook-level evidence — NOT authenticated end-to-end acceptance.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	dispatchedActionName,
	isSupportSessionAction
} from '../src/lib/supportAccess.js';
import { createHandle } from '../src/hooks.server.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '../src/lib/projectGuards.js';

const url = (q) => new URL(`https://miseportal.com/project/abc${q}`);

describe('support-view session-action predicate', () => {
	it('dispatches the first slash key, matching kit call_action', () => {
		assert.equal(dispatchedActionName(url('?/deleteFile&/exitSupportView')), 'deleteFile');
		assert.equal(dispatchedActionName(url('?/exitSupportView&/deleteFile')), 'exitSupportView');
		assert.equal(dispatchedActionName(url('?plain=1')), null);
	});

	it('exempts a genuine exit action', () => {
		assert.equal(isSupportSessionAction(url('?/exitSupportView')), true);
	});

	it('exempts a genuine enter action', () => {
		assert.equal(isSupportSessionAction(url('?/enterSupportView')), true);
	});

	it('does NOT exempt a mutation smuggled ahead of an exit key', () => {
		assert.equal(isSupportSessionAction(url('?/deleteFile&/exitSupportView')), false);
	});

	it('does NOT exempt a mutation with an enter key appended', () => {
		assert.equal(isSupportSessionAction(url('?/updateProject&/enterSupportView')), false);
	});

	it('does NOT exempt plain mutations or actionless posts', () => {
		assert.equal(isSupportSessionAction(url('?/deleteFile')), false);
		assert.equal(isSupportSessionAction(url('')), false);
	});

	it('decodes percent-encoded slash keys the same way the dispatcher does', () => {
		// URLSearchParams decodes %2F in keys; kit's call_action iterates
		// the same decoded params, so the predicate must agree.
		assert.equal(dispatchedActionName(url('?%2FdeleteFile&/exitSupportView')), 'deleteFile');
		assert.equal(isSupportSessionAction(url('?%2FdeleteFile&/exitSupportView')), false);
		assert.equal(isSupportSessionAction(url('?%2FexitSupportView')), true);
	});

	it('handles repeated identical slash keys by the first occurrence', () => {
		assert.equal(dispatchedActionName(url('?/exitSupportView&/exitSupportView')), 'exitSupportView');
		assert.equal(isSupportSessionAction(url('?/exitSupportView&/exitSupportView')), true);
		assert.equal(dispatchedActionName(url('?/enterSupportView&/enterSupportView')), 'enterSupportView');
		assert.equal(isSupportSessionAction(url('?/enterSupportView&/enterSupportView')), true);
		assert.equal(dispatchedActionName(url('?/deleteFile&/deleteFile')), 'deleteFile');
		assert.equal(isSupportSessionAction(url('?/deleteFile&/deleteFile')), false);
		assert.equal(dispatchedActionName(url('?/exitSupportView&/exitSupportView&/deleteFile')), 'exitSupportView');
	});
});

function queryBuilder({ data = null, error = null, thrown = null } = {}) {
	const result = { data, error };
	return {
		select() { return this; },
		eq() { return this; },
		is() { return this; },
		gt() { return this; },
		limit() { return this; },
		maybeSingle() {
			if (thrown) throw thrown;
			return Promise.resolve(result);
		},
		single() {
			if (thrown) throw thrown;
			return Promise.resolve(result);
		},
		then(resolve, reject) {
			if (thrown) return Promise.reject(thrown).then(resolve, reject);
			return Promise.resolve(result).then(resolve, reject);
		}
	};
}

function adminMock({ project = {}, session = {} } = {}) {
	const calls = [];
	return {
		calls,
		from(table) {
			calls.push(table);
			if (table === 'projects') return queryBuilder(project);
			if (table === 'support_sessions') return queryBuilder(session);
			throw new Error(`unexpected table: ${table}`);
		}
	};
}

// The request-scoped Supabase client the hook builds for auth: a
// signed-in admin whose users row confirms the admin role.
function supabaseMock() {
	return {
		auth: {
			getUser: async () => ({
				data: { user: { id: 'admin-1', email: 'admin@miseportal.com' } }
			}),
			signOut: async () => {}
		},
		from(table) {
			if (table === 'users') {
				return queryBuilder({
					data: { role: 'admin', deleted_at: null, suspended_at: null }
				});
			}
			throw new Error(`unexpected table: ${table}`);
		}
	};
}

// Invoke the production hook (src/hooks.server.js) through its
// dependency-injection factory: real hook code, mocked auth/database,
// spy `resolve`. A blocked request must return the 403 Response from
// the hook itself and never touch `resolve`.
async function runActualHook({ query = '?/deleteFile', admin }) {
	const handle = createHandle({
		getSupabaseClient: () => supabaseMock(),
		getAdmin: () => admin,
		resolveTenant: async () => null
	});
	const href = `https://miseportal.com/project/project-1${query}`;
	const event = {
		url: new URL(href),
		request: new Request(href, { method: 'POST' }),
		cookies: { getAll: () => [], set: () => {} },
		locals: {},
		params: { id: 'project-1' }
	};
	let resolveCalls = 0;
	const resolve = async () => {
		resolveCalls += 1;
		return 'downstream-result';
	};
	const originalError = console.error;
	console.error = () => {};
	try {
		const result = await handle({ event, resolve });
		return { result, resolveCalls };
	} finally {
		console.error = originalError;
	}
}

async function assertBlocked(r, admin, expectedCalls) {
	assert.ok(r.result instanceof Response, 'the hook returns its refusal Response');
	assert.equal(r.result.status, 403);
	assert.equal(await r.result.text(), SUPPORT_VIEW_BLOCK_REASON);
	assert.equal(r.resolveCalls, 0, 'downstream handling must not be called');
	assert.deepEqual(admin.calls, expectedCalls);
}

function assertAllowed(r) {
	assert.equal(r.result, 'downstream-result');
	assert.equal(r.resolveCalls, 1, 'downstream handling runs exactly once');
}

describe('support-view boundary — the actual hook, mocked dependencies', () => {
	it('project lookup error: refused with the locked string, resolve never called', async () => {
		const admin = adminMock({ project: { error: new Error('project lookup failed') } });
		await assertBlocked(await runActualHook({ admin }), admin, ['projects']);
	});

	it('session lookup error: refused with the locked string, resolve never called', async () => {
		const admin = adminMock({
			project: { data: { agency_id: 'studio-1' } },
			session: { error: new Error('session lookup failed') }
		});
		await assertBlocked(await runActualHook({ admin }), admin, ['projects', 'support_sessions']);
	});

	it('project lookup throws: refused, resolve never called', async () => {
		const admin = adminMock({ project: { thrown: new Error('database exploded') } });
		await assertBlocked(await runActualHook({ admin }), admin, ['projects']);
	});

	it('session lookup throws: refused, resolve never called', async () => {
		const admin = adminMock({
			project: { data: { agency_id: 'studio-1' } },
			session: { thrown: new Error('database exploded') }
		});
		await assertBlocked(await runActualHook({ admin }), admin, ['projects', 'support_sessions']);
	});

	it('active session + mutation-first crafted URL: mutation refused', async () => {
		const admin = adminMock({
			project: { data: { agency_id: 'studio-1' } },
			session: { data: [{ id: 'session-1' }] }
		});
		const r = await runActualHook({ query: '?/deleteFile&/exitSupportView', admin });
		await assertBlocked(r, admin, ['projects', 'support_sessions']);
	});

	it('active session + percent-encoded mutation-first URL: mutation refused', async () => {
		const admin = adminMock({
			project: { data: { agency_id: 'studio-1' } },
			session: { data: [{ id: 'session-1' }] }
		});
		const r = await runActualHook({ query: '?%2FdeleteFile&/exitSupportView', admin });
		await assertBlocked(r, admin, ['projects', 'support_sessions']);
	});

	it('own-project admin mutation: the authorized success path reaches resolve', async () => {
		const admin = adminMock({ project: { data: { agency_id: 'admin-1' } } });
		const r = await runActualHook({ admin });
		assertAllowed(r);
		assert.deepEqual(admin.calls, ['projects'], 'no session lookup for the admin own project');
	});

	it('foreign project with NO live session: hook permits, resolve reached', async () => {
		const admin = adminMock({
			project: { data: { agency_id: 'studio-1' } },
			session: { data: [] }
		});
		const r = await runActualHook({ admin });
		assertAllowed(r);
		assert.deepEqual(admin.calls, ['projects', 'support_sessions']);
	});

	it('genuine enter/exit actions: exempt, no boundary lookups, resolve reached', async () => {
		for (const query of ['?/enterSupportView', '?/exitSupportView', '?%2FexitSupportView']) {
			const admin = adminMock({
				project: { data: { agency_id: 'studio-1' } },
				session: { data: [{ id: 'session-1' }] }
			});
			const r = await runActualHook({ query, admin });
			assertAllowed(r);
			assert.deepEqual(admin.calls, [], 'session actions skip the project/session lookups');
		}
	});

	it('ambiguous order (exit key first, mutation second): dispatcher runs exit, hook exempts', async () => {
		const admin = adminMock({
			project: { data: { agency_id: 'studio-1' } },
			session: { data: [{ id: 'session-1' }] }
		});
		const r = await runActualHook({ query: '?/exitSupportView&/deleteFile', admin });
		assertAllowed(r);
		assert.deepEqual(admin.calls, []);
	});
});
