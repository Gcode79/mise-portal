// tests/zapier.test.mjs
// Pure-logic checks for the Zapier OAuth provider and polling cursors.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
	hashValue,
	randomToken,
	bearerFrom,
	encodeCursor,
	decodeCursor,
	zapierResult,
	ZAPIER_SCOPES,
	AUTH_CODE_TTL_SECONDS
} from '../src/lib/zapier.js';

test('hashValue is a stable 64-char hex SHA-256', async () => {
	const a = await hashValue('secret-token');
	const b = await hashValue('secret-token');
	const c = await hashValue('secret-toke');
	assert.equal(a, b, 'same input must hash identically');
	assert.notEqual(a, c);
	assert.match(a, /^[0-9a-f]{64}$/);
	// The plaintext must never be recoverable from the digest.
	assert.ok(!a.includes('secret'));
});

test('randomToken is 256-bit hex and unique per call', () => {
	const a = randomToken();
	const b = randomToken();
	assert.match(a, /^[0-9a-f]{64}$/);
	assert.equal(a.length, 64);
	assert.notEqual(a, b);
});

test('bearerFrom parses the Authorization header case-insensitively', () => {
	const mk = (v) => new Request('https://x.test', { headers: { authorization: v } });
	assert.equal(bearerFrom(mk('Bearer abc123')), 'abc123');
	assert.equal(bearerFrom(mk('bearer abc123')), 'abc123');
	assert.equal(bearerFrom(mk('BEARER abc123')), 'abc123');
	assert.equal(bearerFrom(mk('Bearer  abc123 ')), 'abc123');
	// Not a bearer scheme -> no token, never a partial match.
	assert.equal(bearerFrom(mk('Basic abc123')), null);
	assert.equal(bearerFrom(new Request('https://x.test')), null);
});

test('cursor round-trips created_at + id', () => {
	const iso = '2026-10-08T20:00:00.000Z';
	const id = '0192f3c4-5d6e-7a8b-9c0d-1e2f3a4b5c6d';
	const encoded = encodeCursor(iso, id);
	assert.ok(encoded.includes('|'), 'cursor must be a composite tuple');
	assert.deepEqual(decodeCursor(encoded), { iso, id });
});

test('decodeCursor returns null for absent or malformed cursors', () => {
	// A missing cursor means "start from the beginning", not an error.
	assert.equal(decodeCursor(null), null);
	assert.equal(decodeCursor(''), null);
	assert.equal(decodeCursor('garbage'), null);
	assert.equal(decodeCursor('|abc'), null, 'missing iso');
	assert.equal(decodeCursor('2026-10-08T20:00:00.000Z|'), null, 'missing id');
	// An unparseable timestamp must not silently poll from the epoch.
	assert.equal(decodeCursor('not-a-date|abc'), null);
});

test('encodeCursor is empty when either half is missing', () => {
	assert.equal(encodeCursor('2026-10-08T20:00:00.000Z', null), '');
	assert.equal(encodeCursor(null, 'abc'), '');
	assert.equal(encodeCursor(undefined, undefined), '');
});

test('zapierResult emits the standard envelope with id + cursor', () => {
	const out = zapierResult(
		[{ id: 'a', v: 1 }, { id: 'b', v: 2 }],
		(r) => ({ id: r.id, v: r.v }),
		{ iso: '2026-10-08T20:00:00.000Z', id: 'b' }
	);
	assert.equal(out.data.length, 2);
	assert.equal(out.data[0].id, 'a');
	// Zapier dedupes on the id field.
	assert.ok(out.data.every((r) => 'id' in r));
	assert.equal(out.hasMore, true);
	assert.ok(out.cursor.endsWith('|b'));
});

test('zapierResult handles an empty page without inventing a cursor', () => {
	const out = zapierResult([], () => ({ id: 'x' }), null);
	assert.deepEqual(out.data, []);
	assert.equal(out.cursor, '');
	assert.equal(out.hasMore, false);
});

test('scopes are the two Zapier-understood values and codes are short-lived', () => {
	assert.deepEqual(ZAPIER_SCOPES, ['read', 'write']);
	// Single-use codes must expire quickly; Zapier exchanges immediately.
	assert.ok(AUTH_CODE_TTL_SECONDS > 0 && AUTH_CODE_TTL_SECONDS <= 600);
});
test('isRedirectUriAllowed requires exact match against registered list', async () => {
	const { isRedirectUriAllowed } = await import('../src/lib/zapier.js');
	const registered = ['https://zapier.com/dashboard/auth/oauth/return/'];
	assert.equal(isRedirectUriAllowed(registered, 'https://zapier.com/dashboard/auth/oauth/return/'), true);
	assert.equal(isRedirectUriAllowed(registered, 'https://evil.com/'), false);
	assert.equal(isRedirectUriAllowed(registered, 'https://zapier.com/dashboard/auth/oauth/return/?extra=1'), false);
	assert.equal(isRedirectUriAllowed(registered, ''), false);
	assert.equal(isRedirectUriAllowed([], 'https://zapier.com/'), false);
	assert.equal(isRedirectUriAllowed(null, 'https://zapier.com/'), false);
});
