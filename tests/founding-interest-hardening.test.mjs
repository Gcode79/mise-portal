// tests/founding-interest-hardening.test.mjs
//
// M-3 hardening for POST /api/founding-interest (the landing page's
// founding-interest / Leak Check capture). Before this candidate the
// handler persisted to Supabase and did nothing else: no owner
// notification, no spam control, no dedupe. These tests drive the REAL
// handler (house route-test pattern, per tests/zapier-routes.test.mjs):
// PostgREST is stubbed at fetch, email rides the $lib/email.js test
// double (globalThis.__sentEmails).
//
// Pinned behavior:
//  - a clean submission inserts once and notifies the owner once
//    (reply_to = the lead's own address, per the codebase convention);
//  - a filled honeypot answers success and touches nothing at all;
//  - a duplicate (email, challenge) inside 24h answers success, inserts
//    nothing, sends nothing; a different challenge is a new capture;
//  - five captures inside an hour rate-suppress further ones silently;
//  - the pre-existing validation behavior is unchanged.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { POST } from '../src/routes/api/founding-interest/+server.js';

const originalFetch = globalThis.fetch;
let rows, writes, fetchCalls, globalRows;

const response = (data, status = 200) =>
	new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
	rows = [];
	globalRows = [];
	writes = [];
	fetchCalls = 0;
	globalThis.__sentEmails = [];
	process.env.PUBLIC_SUPABASE_URL = 'https://founding.example.test';
	process.env.PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon';
	process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-key';
	process.env.FOUNDING_NOTIFY_EMAIL = 'owner@example.test';
	globalThis.fetch = async (input, init = {}) => {
		fetchCalls += 1;
		const url = new URL(String(input));
		const method = init.method || 'GET';
		if (!url.pathname.endsWith('/founding_interest')) throw new Error(`Unexpected request ${url}`);
		// The handler runs two reads: the per-email suppression query
		// (has an `email` filter) and the global ceiling/throttle read
		// (no email filter). Serve each from its own fixture so the
		// global ceilings are testable in isolation.
		if (method === 'GET') return response(url.searchParams.has('email') ? rows : globalRows);
		writes.push({ method, body: init.body });
		return response(null, 201);
	};
});

afterEach(() => {
	globalThis.fetch = originalFetch;
	for (const k of ['PUBLIC_SUPABASE_URL', 'PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'FOUNDING_NOTIFY_EMAIL'])
		delete process.env[k];
});

const req = (body) =>
	new Request('https://example.test/api/founding-interest', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});

const ago = (ms) => new Date(Date.now() - ms).toISOString();
const HOUR = 3600 * 1000;

test('clean submission inserts once and notifies the owner once', async () => {
	const res = await POST({ request: req({ name: 'Fixture', email: 'lead@example.test', challenge: 'tools' }) });
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), { ok: true });
	assert.equal(writes.length, 1);
	assert.equal(globalThis.__sentEmails.length, 1);
	const mail = globalThis.__sentEmails[0];
	assert.equal(mail.to, 'owner@example.test');
	assert.equal(mail.replyTo, 'lead@example.test');
	assert.match(mail.subject, /Fixture/);
});

test('honeypot filled: success response, no database traffic, no email', async () => {
	const res = await POST({
		request: req({ name: 'Bot', email: 'bot@example.test', challenge: 'tools', website: 'http://spam.example' })
	});
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), { ok: true });
	assert.equal(fetchCalls, 0);
	assert.equal(globalThis.__sentEmails.length, 0);
});

test('duplicate (email, challenge) within 24h is silently suppressed', async () => {
	rows = [{ challenge: 'tools', created_at: ago(2 * HOUR) }];
	const res = await POST({ request: req({ name: 'Fixture', email: 'lead@example.test', challenge: 'tools' }) });
	assert.equal(res.status, 200);
	assert.equal(writes.length, 0);
	assert.equal(globalThis.__sentEmails.length, 0);
});

test('same email with a different challenge is a new capture', async () => {
	rows = [{ challenge: 'tools', created_at: ago(2 * HOUR) }];
	const res = await POST({ request: req({ name: 'Fixture', email: 'lead@example.test', challenge: 'approvals' }) });
	assert.equal(res.status, 200);
	assert.equal(writes.length, 1);
	assert.equal(globalThis.__sentEmails.length, 1);
});

test('five captures inside an hour rate-suppress the next one silently', async () => {
	rows = Array.from({ length: 5 }, (_, i) => ({ challenge: ['organized', 'approvals', 'paid-first', 'tools', null][i], created_at: ago(10 * 60 * 1000) }));
	const res = await POST({ request: req({ name: 'Fixture', email: 'lead@example.test', challenge: 'organized' }) });
	assert.equal(res.status, 200);
	assert.equal(writes.length, 0);
	assert.equal(globalThis.__sentEmails.length, 0);
});

test('global hourly ceiling: over-ceiling answers ok, persists nothing, sends nothing', async () => {
	rows = [];
	globalRows = Array.from({ length: 125 }, () => ({ created_at: ago(10 * 60 * 1000) }));
	const res = await POST({ request: req({ name: 'Fixture', email: 'fresh@example.test', challenge: 'tools' }) });
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), { ok: true });
	assert.equal(writes.length, 0);
	assert.equal(globalThis.__sentEmails.length, 0);
});

test('notify throttle: a capture inside the gap is saved but the owner email is skipped', async () => {
	rows = [];
	globalRows = [{ created_at: ago(60 * 1000) }];
	const res = await POST({ request: req({ name: 'Fixture', email: 'fresh@example.test', challenge: 'tools' }) });
	assert.equal(res.status, 200);
	assert.equal(writes.length, 1, 'the lead is still captured');
	assert.equal(globalThis.__sentEmails.length, 0, 'but the owner inbox is not flooded');
});

test('validation is unchanged: a bad email still earns a 400 and writes nothing', async () => {
	const res = await POST({ request: req({ name: 'Fixture', email: 'not-an-email', challenge: 'tools' }) });
	assert.equal(res.status, 400);
	assert.equal(writes.length, 0);
	assert.equal(globalThis.__sentEmails.length, 0);
});

test('source: the landing form carries the honeypot field in its payload', async () => {
	const { readFile } = await import('node:fs/promises');
	const page = await readFile(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');
	assert.match(page, /name="website"/);
	assert.match(page, /website: hpWebsite/);
});
