// Findings #7 — the central account gate in src/hooks.server.js:
//   * users row looked up by immutable auth id (never email), via
//     .maybeSingle() so "no row yet" is not an error;
//   * a lookup ERROR fails closed with 503 (the lookup is what
//     enforces the deleted/suspended gates — waving the session
//     through as a client on error defeats both);
//   * deleted -> signOut + 303 /login?error=account-deleted;
//   * suspended (non-admin) -> signOut + 303 /login?error=account-suspended;
//   * suspended admin -> through (existing exemption);
//   * the pre-030 schema (deleted_at/suspended_at columns absent)
//     still falls back to the role-only select, BY ID.
//
// Executed against the REAL handle with the three outside-world
// modules stubbed via module hooks (the A02 pattern). Denied cases
// are the point: each must refuse, never resolve.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const fakeSupabaseClientModule = `
let cols = '';
export function getSupabase() {
	return {
		auth: {
			getUser: async () => ({ data: { user: { id: 'user-1', email: 'MixedCase@Example.test' } } }),
			signOut: async () => { globalThis.__gateSignOuts = (globalThis.__gateSignOuts || 0) + 1; }
		},
		from: () => ({
			select: (c) => { cols = c; return chain(); }
		})
	};
	function chain() {
		return {
			eq: (col, val) => { globalThis.__gateEq = [col, val]; return chain(); },
			maybeSingle: async () => {
				const mode = globalThis.__gateMode;
				if (mode === 'lookup-error') return { data: null, error: { message: 'connection reset by peer' } };
				if (mode === 'pre030') {
					if (cols.includes('deleted_at')) return { data: null, error: { message: 'column users.deleted_at does not exist' } };
					return { data: { role: 'agency' }, error: null };
				}
				if (mode === 'norow') return { data: null, error: null };
				if (mode === 'deleted') return { data: { role: 'agency', deleted_at: '2026-01-01T00:00:00Z', suspended_at: null }, error: null };
				if (mode === 'suspended') return { data: { role: 'agency', deleted_at: null, suspended_at: '2026-01-01T00:00:00Z' }, error: null };
				if (mode === 'suspended-admin') return { data: { role: 'admin', deleted_at: null, suspended_at: '2026-01-01T00:00:00Z' }, error: null };
				return { data: { role: 'agency', deleted_at: null, suspended_at: null }, error: null };
			}
		};
	}
}
`;
const fakeAdminModule = `
export function getAdminClient() {
	return { from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: null, error: null }) }) };
}
`;
const fakeDomainsModule = `
export async function resolveTenantByHost() { return null; }
`;
const hooks = `
const fakes = {
	'$lib/supabaseClient.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeSupabaseClientModule))},
	'$lib/supabaseAdmin.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeAdminModule))},
	'$lib/studioDomains.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeDomainsModule))}
};
export async function resolve(specifier, context, nextResolve) {
	if (Object.prototype.hasOwnProperty.call(fakes, specifier)) return { url: fakes[specifier], shortCircuit: true };
	return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(hooks));

const { handle } = await import('../src/hooks.server.js');

function makeEvent(path = '/dashboard') {
	return {
		cookies: { getAll: () => [], setAll: () => {}, get: () => undefined, set: () => {}, delete: () => {} },
		request: new Request(`https://miseportal.com${path}`, { method: 'GET' }),
		url: new URL(`https://miseportal.com${path}`),
		params: {},
		locals: {}
	};
}

async function run(mode, path) {
	globalThis.__gateMode = mode;
	globalThis.__gateSignOuts = 0;
	globalThis.__gateEq = null;
	let resolved = false;
	const event = makeEvent(path);
	const resolve = async () => { resolved = true; return new Response('resolved', { status: 200 }); };
	let thrown = null;
	let res = null;
	try {
		res = await handle({ event, resolve });
	} catch (e) {
		thrown = e;
	}
	return { res, thrown, resolved, event };
}

describe('account gate — lookup keyed by immutable id', () => {
	it('queries users by id with the auth user id, never by email', async () => {
		const { resolved } = await run('agency');
		assert.equal(resolved, true);
		assert.deepEqual(globalThis.__gateEq, ['id', 'user-1']);
	});

	it('healthy agency resolves with its role attached', async () => {
		const { res, event } = await run('agency');
		assert.equal(res.status, 200);
		assert.equal(event.locals.user.role, 'agency');
	});

	it('no users row yet still resolves as client (existing semantics)', async () => {
		const { res, event } = await run('norow');
		assert.equal(res.status, 200);
		assert.equal(event.locals.user.role, 'client');
	});

	it('pre-030 schema falls back to the role-only select by id', async () => {
		const { res, event } = await run('pre030');
		assert.equal(res.status, 200);
		assert.equal(event.locals.user.role, 'agency');
		assert.deepEqual(globalThis.__gateEq, ['id', 'user-1']);
	});
});

describe('account gate — denied cases refuse, never resolve', () => {
	it('deleted account: signOut + 303 to /login?error=account-deleted', async () => {
		const { thrown, resolved } = await run('deleted');
		assert.equal(resolved, false);
		assert.equal(thrown.status, 303);
		assert.equal(thrown.location, '/login?error=account-deleted');
		assert.equal(globalThis.__gateSignOuts, 1);
	});

	it('suspended studio: signOut + 303 to /login?error=account-suspended', async () => {
		const { thrown, resolved } = await run('suspended');
		assert.equal(resolved, false);
		assert.equal(thrown.status, 303);
		assert.equal(thrown.location, '/login?error=account-suspended');
		assert.equal(globalThis.__gateSignOuts, 1);
	});

	it('lookup error: 503 fail-closed, resolve never called', async () => {
		const { res, resolved } = await run('lookup-error');
		assert.equal(resolved, false);
		assert.equal(res.status, 503);
	});

	it('suspended admin is exempt and resolves (existing rule)', async () => {
		const { res, resolved } = await run('suspended-admin');
		assert.equal(resolved, true);
		assert.equal(res.status, 200);
	});
});
