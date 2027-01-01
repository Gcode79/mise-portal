// A02 — the support-view mutation block in src/hooks.server.js must
// fail CLOSED: when its own checks throw, a non-GET project-keyed
// request is refused with the B1 string instead of being waved
// through on a logged error. Executed against the REAL handle with
// the three outside-world modules stubbed (user-scoped client, admin
// client, tenant lookup) via module hooks — the pattern from the
// ENG-12 regression file.
//
// Matrix (admin session, POST /api/projects/<id> unless noted):
//   block queries throw            -> 403 + B1 string   (the fix)
//   healthy + live support session -> 403 + B1 string   (unchanged)
//   healthy + no live session      -> 200 resolved      (unchanged)
//   GET + queries throw            -> 200 resolved      (block never engages)
//   enterSupportView + throw       -> 200 resolved      (exempt action)
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

let mode; // 'throw' | 'live' | 'none'

const fakeSupabaseClientModule = `
export function getSupabase() {
	return {
		auth: {
			getUser: async () => ({ data: { user: { id: 'admin1', email: 'admin@example.test' } } }),
			signOut: async () => {}
		},
		from: () => ({
			select: () => ({
				eq: () => ({
					single: async () => ({ data: { role: 'admin', deleted_at: null, suspended_at: null }, error: null }),
					maybeSingle: async () => ({ data: { role: 'admin', deleted_at: null, suspended_at: null }, error: null })
				})
			})
		})
	};
}
`;
const fakeAdminModule = `
function builder(table) {
	const b = {
		select() { return b; },
		eq() { return b; },
		is() { return b; },
		gt() { return b; },
		order() { return b; },
		limit() { return b; },
		async maybeSingle() {
			if (globalThis.__a02Mode === 'throw') throw new Error('forced block failure');
			return { data: { agency_id: 'studio1' }, error: null };
		},
		then(res, rej) {
			if (globalThis.__a02Mode === 'throw') { rej(new Error('forced block failure')); return; }
			res({ data: globalThis.__a02Mode === 'live' ? [{ id: 'sess1' }] : [], error: null });
		}
	};
	return b;
}
export function getAdminClient() { return { from: (t) => builder(t) }; }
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

function makeEvent({ method = 'POST', path = '/api/projects/proj1', search = '' } = {}) {
	return {
		cookies: { getAll: () => [], setAll: () => {}, get: () => undefined, set: () => {}, delete: () => {} },
		request: new Request(`https://miseportal.com${path}${search}`, { method }),
		url: new URL(`https://miseportal.com${path}${search}`),
		params: { id: 'proj1' },
		locals: {}
	};
}
const resolve = async () => new Response('resolved', { status: 200 });

beforeEach(() => { globalThis.__a02Mode = mode; });

describe('A02 — support-view mutation block fails closed', () => {
	it('block queries throw: the mutation is REFUSED (403 + B1 string), not waved through', async () => {
		mode = 'throw'; globalThis.__a02Mode = mode;
		const res = await handle({ event: makeEvent(), resolve });
		assert.equal(res.status, 403);
		assert.equal(await res.text(), 'Disabled in read-only support view');
	});

	it('healthy queries + live support session: still refused (healthy path unchanged)', async () => {
		mode = 'live'; globalThis.__a02Mode = mode;
		const res = await handle({ event: makeEvent(), resolve });
		assert.equal(res.status, 403);
		assert.equal(await res.text(), 'Disabled in read-only support view');
	});

	it('healthy queries + no live session: the request resolves (unchanged)', async () => {
		mode = 'none'; globalThis.__a02Mode = mode;
		const res = await handle({ event: makeEvent(), resolve });
		assert.equal(res.status, 200);
		assert.equal(await res.text(), 'resolved');
	});

	it('GET requests are never blocked by the block, even when its queries throw', async () => {
		mode = 'throw'; globalThis.__a02Mode = mode;
		const res = await handle({ event: makeEvent({ method: 'GET' }), resolve });
		assert.equal(res.status, 200);
	});

	it('the enterSupportView action stays exempt, even when the queries throw', async () => {
		mode = 'throw'; globalThis.__a02Mode = mode;
		const res = await handle({ event: makeEvent({ search: '?/enterSupportView' }), resolve });
		assert.equal(res.status, 200);
	});
});
