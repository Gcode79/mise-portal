// tests/partners-signup.test.mjs — audit item: the anonymous
// partners/signup endpoint gets a global hourly ceiling (row /
// payout-details spam bound), flag-gating intact, returning-code
// behavior preserved. Drives the REAL handler, PostgREST at fetch.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { POST } from '../src/routes/api/partners/signup/+server.js';

const originalFetch = globalThis.fetch;
let writes, recentCount;

const json = (data, status = 200, headers = {}) =>
	new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

beforeEach(() => {
	writes = [];
	recentCount = 0;
	process.env.PUBLIC_SUPABASE_URL = 'https://signups.example.test';
	process.env.PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon';
	process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-key';
	process.env.FEATURE_MISE_PARTNERS = '1';
	globalThis.fetch = async (input, init = {}) => {
		const url = new URL(String(input));
		const method = init.method || 'GET';
		if (!url.pathname.endsWith('/affiliates')) throw new Error(`Unexpected request ${method} ${url}`);
		if (method === 'HEAD') {
			return new Response(null, { status: 200, headers: { 'content-range': `0-0/${recentCount}` } });
		}
		if (method === 'GET') {
			// maybeSingle lookups: existing-email probe, code-collision probe.
			if ((url.searchParams.get('email') ?? '').includes('taken@')) {
				return json({ code: 'TAKEN-1234' });
			}
			return json({ code: 'PGRST116', message: 'no rows' }, 406);
		}
		if (method === 'POST') {
			writes.push(init.body);
			return new Response(null, { status: 201 });
		}
		throw new Error(`Unexpected method ${method}`);
	};
});

afterEach(() => {
	globalThis.fetch = originalFetch;
	for (const k of ['PUBLIC_SUPABASE_URL', 'PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'FEATURE_MISE_PARTNERS'])
		delete process.env[k];
});

const req = (body) =>
	new Request('https://example.test/api/partners/signup', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});

const valid = { name: 'New Person', email: 'new@example.test', payout_method: 'venmo', payout_details: '@handle' };

test('new signup inserts once and returns a code', async () => {
	const res = await POST({ request: req(valid) });
	assert.equal(res.status, 201);
	const body = await res.json();
	assert.equal(body.ok, true);
	assert.match(body.code, /^[A-Z]+-[A-Z2-9]{4}$/);
	assert.equal(writes.length, 1);
});

test('returning email hands back the existing code without inserting', async () => {
	const res = await POST({ request: req({ ...valid, email: 'taken@example.test' }) });
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), {
		ok: true,
		code: 'TAKEN-1234',
		link: 'https://miseportal.com/?ref=TAKEN-1234',
		returning: true
	});
	assert.equal(writes.length, 0);
});

test('over the hourly ceiling: 429 and nothing inserted', async () => {
	recentCount = 60;
	const res = await POST({ request: req(valid) });
	assert.equal(res.status, 429);
	assert.equal(writes.length, 0);
});

test('flag off still 404s; invalid payload still 400s', async () => {
	process.env.FEATURE_MISE_PARTNERS = '0';
	assert.equal((await POST({ request: req(valid) })).status, 404);
	process.env.FEATURE_MISE_PARTNERS = '1';
	assert.equal((await POST({ request: req({ ...valid, payout_method: 'crypto' }) })).status, 400);
	assert.equal(writes.length, 0);
});
