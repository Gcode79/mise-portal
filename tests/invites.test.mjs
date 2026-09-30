// tests/invites.test.mjs
//
// Magic invite link unit tests. Token crypto + invite validity rules only —
// no database. Run with: npm test
//
// The database half (acceptInvite's guarded increment, revoke, membership)
// is covered by scripts/test-invites.sql, which runs in the Supabase SQL
// editor AFTER migration 009 is applied.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { newInviteToken, hashInviteToken, isInviteUsable, isInviteNotUsableError } from '../src/lib/invites.js';

describe('invite tokens', () => {
	it('generates 256-bit base64url tokens', async () => {
		const token = await newInviteToken();
		// 32 bytes -> 43 base64url chars, no padding.
		assert.equal(token.length, 43);
		assert.match(token, /^[A-Za-z0-9_-]{43}$/);
	});

	it('generates unique tokens', async () => {
		const tokens = new Set();
		for (let i = 0; i < 50; i++) tokens.add(await newInviteToken());
		assert.equal(tokens.size, 50);
	});

	it('hashes deterministically (SHA-256 hex)', async () => {
		const token = await newInviteToken();
		const h1 = await hashInviteToken(token);
		const h2 = await hashInviteToken(token);
		assert.equal(h1, h2);
		assert.match(h1, /^[0-9a-f]{64}$/);
	});

	it('different tokens hash differently', async () => {
		const a = await hashInviteToken(await newInviteToken());
		const b = await hashInviteToken(await newInviteToken());
		assert.notEqual(a, b);
	});

	it('the hash reveals nothing usable — it is not the token', async () => {
		const token = await newInviteToken();
		const hash = await hashInviteToken(token);
		assert.ok(!hash.includes(token.slice(0, 8)));
	});
});

describe('invite validity', () => {
	const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
	const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
	const base = () => ({ revoked_at: null, expires_at: future, uses: 0, max_uses: 5 });

	it('accepts a fresh invite', () => {
		assert.equal(isInviteUsable(base()), true);
	});

	it('rejects revoked invites', () => {
		assert.equal(isInviteUsable({ ...base(), revoked_at: new Date().toISOString() }), false);
	});

	it('rejects expired invites', () => {
		assert.equal(isInviteUsable({ ...base(), expires_at: past }), false);
	});

	it('rejects invites that hit their join cap', () => {
		assert.equal(isInviteUsable({ ...base(), uses: 5 }), false);
		assert.equal(isInviteUsable({ ...base(), uses: 6 }), false);
	});

	it('accepts an invite one join below the cap', () => {
		assert.equal(isInviteUsable({ ...base(), uses: 4 }), true);
	});

	it('rejects null/undefined invites', () => {
		assert.equal(isInviteUsable(null), false);
		assert.equal(isInviteUsable(undefined), false);
	});
});

describe('isInviteNotUsableError', () => {
	it('detects the RPC raise (P0001 + invite_not_usable)', () => {
		const err = new Error('invite_not_usable');
		err.code = 'P0001';
		assert.equal(isInviteNotUsableError(err), true);
	});

	it('rejects other Postgres errors', () => {
		const err = new Error('something else');
		err.code = 'P0001';
		assert.equal(isInviteNotUsableError(err), false);
	});

	it('rejects non-P0001 codes', () => {
		const err = new Error('invite_not_usable');
		err.code = '23505';
		assert.equal(isInviteNotUsableError(err), false);
	});

	it('rejects null/undefined', () => {
		assert.equal(isInviteNotUsableError(null), false);
		assert.equal(isInviteNotUsableError(undefined), false);
	});
});
