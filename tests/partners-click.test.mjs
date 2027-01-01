// tests/partners-click.test.mjs — review item: the unauthenticated
// click beacon gets hourly ceilings (per-affiliate + global) so
// guessed FIRSTNAME-XXXX codes cannot inflate stats unboundedly.
// Drives the REAL handler with PostgREST stubbed at fetch (house
// pattern); the mise_partners flag is forced on via its env override.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { POST } from '../src/routes/api/partners/click/+server.js';

const originalFetch = globalThis.fetch;
let writes, globalCount, affiliateCount;

const json = (data, status = 200, headers = {}) =>
	new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

beforeEach(() => {
	writes = [];
	globalCount = 0;
	affiliateCount = 0;
	process.env.PUBLIC_SUPABASE_URL = 'https://clicks.example.test';
	process.env.PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon';
	process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-key';
	process.env.FEATURE_MISE_PARTNERS = '1';
	globalThis.fetch = async (input, init = {}) => {
		const url = new URL(String(input));
		const method = init.method || 'GET';
		if (url.pathname.endsWith('/affiliates') && method === 'GET') {
			const code = url.searchParams.get('code') ?? '';
			if (!code.includes('MARIA-7X2Q')) {
				return json({ code: 'PGRST116', message: 'no rows' }, 406);
			}
			return json({ id: 'aff-1', code: 'MARIA-7X2Q', status: 'active' });
		}
		if (url.pathname.endsWith('/affiliate_clicks')) {
			if (method === 'HEAD') {
				// Schema fidelity (2026-12-31 audit regression): the real
				// table's timestamp is `clicked_at` (migration 042); a
				// created_at filter is a PostgREST 400 in production.
				if (url.searchParams.has('created_at')) {
					return json({ code: '42703', message: 'column affiliate_clicks.created_at does not exist' }, 400);
				}
				const n = url.searchParams.has('affiliate_id') ? affiliateCount : globalCount;
				return new Response(null, { status: 200, headers: { 'content-range': `0-0/${n}` } });
			}
			if (method === 'POST') {
				writes.push(init.body);
				return new Response(null, { status: 201 });
			}
		}
		throw new Error(`Unexpected request ${method} ${url}`);
	};
});

afterEach(() => {
	globalThis.fetch = originalFetch;
	for (const k of ['PUBLIC_SUPABASE_URL', 'PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'FEATURE_MISE_PARTNERS'])
		delete process.env[k];
});

const req = (body) =>
	new Request('https://example.test/api/partners/click', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});

test('under the ceilings a click is tracked once', async () => {
	const res = await POST({ request: req({ code: 'MARIA-7X2Q', landing_page: '/pricing' }) });
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), { ok: true, tracked: true });
	assert.equal(writes.length, 1);
});

test('per-affiliate ceiling: over-ceiling answers untracked and inserts nothing', async () => {
	affiliateCount = 1000;
	const res = await POST({ request: req({ code: 'MARIA-7X2Q' }) });
	assert.deepEqual(await res.json(), { ok: true, tracked: false });
	assert.equal(writes.length, 0);
});

test('global ceiling: over-ceiling answers untracked and inserts nothing', async () => {
	globalCount = 10000;
	const res = await POST({ request: req({ code: 'MARIA-7X2Q' }) });
	assert.deepEqual(await res.json(), { ok: true, tracked: false });
	assert.equal(writes.length, 0);
});

test('unknown code stays untracked; flag off still 404s', async () => {
	const res = await POST({ request: req({ code: 'NOBODY-0000' }) });
	assert.deepEqual(await res.json(), { ok: true, tracked: false });
	assert.equal(writes.length, 0);

	process.env.FEATURE_MISE_PARTNERS = '0';
	const off = await POST({ request: req({ code: 'MARIA-7X2Q' }) });
	assert.equal(off.status, 404);
});
