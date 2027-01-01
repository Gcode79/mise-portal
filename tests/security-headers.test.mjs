// Findings #4 — security headers applied centrally in hooks handle:
//   X-Frame-Options SAMEORIGIN (own SlideOver iframe still works),
//   X-Content-Type-Options nosniff, Referrer-Policy,
//   Permissions-Policy (camera/mic/geo off — app uses none),
//   HSTS on HTTPS only, CSP REPORT-ONLY (never enforcing here).
// Set-if-absent: an endpoint's stricter header (vault files' DENY)
// must survive untouched.
//
// Executed against the REAL handle with outside-world stubs (A02
// pattern); resolve() is the test's own response factory.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const fakeSupabaseClientModule = `
export function getSupabase() {
	const signedIn = globalThis.__hdrMode === 'lookup-error';
	return {
		auth: {
			getUser: async () => ({ data: { user: signedIn ? { id: 'user-1', email: 'u@example.test' } : null } }),
			signOut: async () => {}
		},
		from: () => ({
			select: () => ({
				eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'connection reset by peer' } }) })
			})
		})
	};
}
`;
const fakeAdminModule = `export function getAdminClient() { return { from: () => ({}) }; }`;
const fakeDomainsModule = `export async function resolveTenantByHost() { return null; }`;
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

/** @param {{ url?: string, headers?: Record<string,string> }} [opts] */
function makeEvent({ url = 'https://miseportal.com/', headers } = {}) {
	return {
		cookies: { getAll: () => [], setAll: () => {}, get: () => undefined, set: () => {}, delete: () => {} },
		request: new Request(url, { method: 'GET' }),
		url: new URL(url),
		params: {},
		locals: {}
	};
}

describe('security headers — resolved responses', () => {
	it('sets frame protection, nosniff, referrer, permissions, HSTS and report-only CSP', async () => {
		globalThis.__hdrMode = 'anon';
		const res = await handle({ event: makeEvent(), resolve: async () => new Response('ok') });
		assert.equal(res.status, 200);
		assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
		assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
		assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
		assert.equal(res.headers.get('cache-control'), 'private, no-cache, must-revalidate', 'authenticated responses are never shared-cacheable');
		assert.match(res.headers.get('permissions-policy') ?? '', /camera=\(\)/);
		assert.match(res.headers.get('strict-transport-security') ?? '', /max-age=31536000/);
		const cspRo = res.headers.get('content-security-policy-report-only') ?? '';
		assert.match(cspRo, /frame-ancestors 'self'/);
		assert.match(cspRo, /default-src 'self'/);
		assert.match(cspRo, /report-to csp-endpoint/, 'violations are routed to the collector');
		assert.match(
			res.headers.get('reporting-endpoints') ?? '',
			/csp-endpoint="https:\/\/[^"]*\/api\/csp-report"/,
			'Reporting-Endpoints names the absolute collector URL'
		);
	});

	it('preserves an endpoint-set Cache-Control (vault/tax no-store)', async () => {
		globalThis.__hdrMode = 'anon';
		const res = await handle({
			event: makeEvent(),
			resolve: async () => new Response('file', { headers: { 'Cache-Control': 'no-store' } })
		});
		assert.equal(res.headers.get('cache-control'), 'no-store');
	});

	it('never emits an ENFORCING Content-Security-Policy', async () => {
		globalThis.__hdrMode = 'anon';
		const res = await handle({ event: makeEvent(), resolve: async () => new Response('ok') });
		assert.equal(res.headers.get('content-security-policy'), null);
	});

	it('omits HSTS on plain-HTTP requests', async () => {
		globalThis.__hdrMode = 'anon';
		const res = await handle({
			event: makeEvent({ url: 'http://localhost:5173/' }),
			resolve: async () => new Response('ok')
		});
		assert.equal(res.headers.get('strict-transport-security'), null);
		assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
	});

	it('preserves an endpoint-stricter X-Frame-Options (vault file DENY)', async () => {
		globalThis.__hdrMode = 'anon';
		const res = await handle({
			event: makeEvent(),
			resolve: async () => new Response('file', { headers: { 'X-Frame-Options': 'DENY' } })
		});
		assert.equal(res.headers.get('x-frame-options'), 'DENY');
	});
});

describe('security headers — early refuse responses', () => {
	it('the fail-closed 503 carries the headers too', async () => {
		globalThis.__hdrMode = 'lookup-error';
		const res = await handle({ event: makeEvent(), resolve: async () => new Response('ok') });
		assert.equal(res.status, 503);
		assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
		assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
	});
});
