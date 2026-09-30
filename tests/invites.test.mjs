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

import { newInviteToken, hashInviteToken, isInviteUsable, inviteClaimExpiryFilter } from '../src/lib/invites.js';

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

describe('invite claim expiry filter', () => {
	it('builds a PostgREST or-filter with the current time', () => {
		const now = new Date('2026-09-30T00:00:00.000Z');
		const filter = inviteClaimExpiryFilter(now);
		assert.equal(filter, 'expires_at.is.null,expires_at.gt.2026-09-30T00:00:00.000Z');
	});

	it('defaults to the current time', () => {
		const before = new Date().toISOString();
		const filter = inviteClaimExpiryFilter();
		const after = new Date().toISOString();
		const ts = filter.replace('expires_at.is.null,expires_at.gt.', '');
		assert.ok(ts >= before && ts <= after, `timestamp ${ts} should be ~now`);
	});

	it('keeps NULL-expiry rows claimable (never expires)', () => {
		assert.match(inviteClaimExpiryFilter(), /^expires_at\.is\.null,/);
	});
});
