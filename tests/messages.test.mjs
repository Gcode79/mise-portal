// tests/messages.test.mjs
// Phase 30: In-portal messaging — unit tests for pure logic.
// RLS isolation is enforced at the DB level (migration 052) and verified
// by the API route's loadProjectForUser access check. These tests cover
// the logic that doesn't need a live DB: validation, query parsing,
// and the pagination/polling contract.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	validateMessageBody,
	parseMessageQuery,
	MAX_MESSAGE_LENGTH,
	DEFAULT_LIMIT,
	MAX_LIMIT,
	POLL_INTERVAL
} from '../src/lib/messages.js';

describe('validateMessageBody', () => {
	it('accepts a normal message', () => {
		const r = validateMessageBody('Hello, how is the project going?');
		assert.equal(r.valid, true);
	});

	it('rejects empty and whitespace-only', () => {
		assert.equal(validateMessageBody('').valid, false);
		assert.equal(validateMessageBody('   ').valid, false);
		assert.equal(validateMessageBody('\n\t').valid, false);
	});

	it('rejects over the 2000-char limit', () => {
		const long = 'x'.repeat(MAX_MESSAGE_LENGTH + 1);
		const r = validateMessageBody(long);
		assert.equal(r.valid, false);
		assert.match(r.error, /too long/);
	});

	it('accepts exactly 2000 chars', () => {
		const exact = 'x'.repeat(MAX_MESSAGE_LENGTH);
		assert.equal(validateMessageBody(exact).valid, true);
	});

	it('handles null/undefined safely', () => {
		assert.equal(validateMessageBody(null).valid, false);
		assert.equal(validateMessageBody(undefined).valid, false);
	});
});

describe('parseMessageQuery', () => {
	it('returns defaults with no params', () => {
		const r = parseMessageQuery(new URLSearchParams());
		assert.equal(r.before, null);
		assert.equal(r.since, null);
		assert.equal(r.limit, DEFAULT_LIMIT);
	});

	it('parses cursor pagination params', () => {
		const r = parseMessageQuery(new URLSearchParams('before=abc-123&limit=25'));
		assert.equal(r.before, 'abc-123');
		assert.equal(r.limit, 25);
	});

	it('parses polling params', () => {
		const ts = new Date().toISOString();
		const r = parseMessageQuery(new URLSearchParams(`since=${encodeURIComponent(ts)}`));
		assert.equal(r.since, ts);
		assert.equal(r.limit, DEFAULT_LIMIT);
	});

	it('clamps limit to MAX_LIMIT', () => {
		const r = parseMessageQuery(new URLSearchParams('limit=9999'));
		assert.equal(r.limit, MAX_LIMIT);
	});

	it('falls back to default on invalid limit', () => {
		assert.equal(parseMessageQuery(new URLSearchParams('limit=abc')).limit, DEFAULT_LIMIT);
		assert.equal(parseMessageQuery(new URLSearchParams('limit=0')).limit, DEFAULT_LIMIT);
		assert.equal(parseMessageQuery(new URLSearchParams('limit=-5')).limit, DEFAULT_LIMIT);
	});
});

describe('messaging constants', () => {
	it('poll interval is 15 seconds', () => {
		assert.equal(POLL_INTERVAL, 15000);
	});

	it('default limit is 50', () => {
		assert.equal(DEFAULT_LIMIT, 50);
	});
});

describe('RLS isolation contract', () => {
	// These document the invariants the migration + API must enforce.
	// Verified by: migration 052 RLS policies + API route access checks.
	// Unit tests cannot exercise Postgres RLS without a live DB, so we
	// assert the structural contract here.

	it('migration 052 defines INSERT-only policies (no UPDATE/DELETE)', async () => {
		const { readFileSync } = await import('node:fs');
		const sql = readFileSync(new URL('../migrations/052_project_messages.sql', import.meta.url), 'utf8');
		// INSERT policy exists
		assert.match(sql, /for insert/i);
		// SELECT policies exist
		assert.match(sql, /for select/i);
		// No UPDATE or DELETE policies
		assert.doesNotMatch(sql, /for update/i);
		assert.doesNotMatch(sql, /for delete/i);
	});

	it('migration enforces body length via CHECK constraint', async () => {
		const { readFileSync } = await import('node:fs');
		const sql = readFileSync(new URL('../migrations/052_project_messages.sql', import.meta.url), 'utf8');
		assert.match(sql, /char_length\(trim\(body\)\) > 0/i);
		assert.match(sql, /char_length\(body\) <= 2000/i);
	});

	it('migration has the project_id + created_at DESC index', async () => {
		const { readFileSync } = await import('node:fs');
		const sql = readFileSync(new URL('../migrations/052_project_messages.sql', import.meta.url), 'utf8');
		assert.match(sql, /project_id,\s*created_at desc/i);
	});

	it('API route enforces project access before returning messages', async () => {
		const { readFileSync } = await import('node:fs');
		const route = readFileSync(
			new URL('../src/routes/api/projects/[id]/messages/+server.js', import.meta.url),
			'utf8'
		);
		// Both GET and POST call loadProjectForUser before touching data
		assert.match(route, /loadProjectForUser/);
		// 403 on access failure
		assert.match(route, /403/);
		// Messages are scoped to the project id from the URL
		assert.match(route, /getMessages\(admin, params\.id/);
		// The data layer scopes by project_id
		const lib = readFileSync(
			new URL('../src/lib/messages.js', import.meta.url),
			'utf8'
		);
		assert.match(lib, /\.eq\('project_id', projectId\)/);
	});
});
