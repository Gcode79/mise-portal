// tests/contracts.test.mjs
//
// Contracts + e-signature tests. Pure logic — no database, no network,
// no SvelteKit. Run with: npm test  (node --test tests/)
//
// Covers: the canonical signing string, signature hash determinism, and
// verifyContract() — the tamper-evidence half. The DB half (migration 028
// table + indexes, status transitions, concurrency guards) is verified by
// the deploy prompt's migration checks; the guarded status transitions are
// single UPDATE ... WHERE status = <old> statements exercised against the
// real database by the deploy verification.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	canonicalSigningString,
	computeSignatureHash,
	verifyContract,
	CONTRACT_DRAFT,
	CONTRACT_SENT,
	CONTRACT_SIGNED
} from '../src/lib/contracts.js';

const BASE = {
	id: '11111111-2222-3333-4444-555555555555',
	body: 'The studio will deliver a logo. The client will pay $500.',
	signerName: 'Jane Client',
	signerEmail: 'jane@example.com',
	signedAt: '2026-09-30T12:00:00.000Z'
};

describe('canonicalSigningString', () => {
	it('is deterministic for the same inputs', () => {
		assert.equal(canonicalSigningString(BASE), canonicalSigningString({ ...BASE }));
	});

	it('changes when any attested field changes', () => {
		const variants = [
			{ ...BASE, body: BASE.body + ' ' },
			{ ...BASE, signerName: 'Jane  Client' },
			{ ...BASE, signerEmail: 'JANE@example.com' },
			{ ...BASE, signedAt: '2026-09-30T12:00:01.000Z' },
			{ ...BASE, id: '99999999-2222-3333-4444-555555555555' }
		];
		for (const v of variants) {
			assert.notEqual(canonicalSigningString(v), canonicalSigningString(BASE), JSON.stringify(v));
		}
	});

	it('is unambiguous across field boundaries', () => {
		// A newline inside the body must not be confusable with a field
		// separator — the version prefix anchors the format.
		const s = canonicalSigningString(BASE);
		assert.ok(s.startsWith('mise-contract-v1\n'));
		assert.equal(s.split('\n').length, 6);
	});
});

describe('computeSignatureHash', () => {
	it('produces a 64-char hex sha256', () => {
		const h = computeSignatureHash(BASE);
		assert.match(h, /^[0-9a-f]{64}$/);
	});

	it('is deterministic', () => {
		assert.equal(computeSignatureHash(BASE), computeSignatureHash({ ...BASE }));
	});
});

describe('verifyContract', () => {
	function signedContract(overrides = {}) {
		const parts = { ...BASE, ...overrides };
		return {
			id: parts.id,
			status: CONTRACT_SIGNED,
			body: parts.body,
			signer_name: parts.signerName,
			signer_email: parts.signerEmail,
			signed_at: parts.signedAt,
			signature_hash: computeSignatureHash(parts)
		};
	}

	it('verifies a genuinely signed contract', () => {
		assert.equal(verifyContract(signedContract()), true);
	});

	it('fails when the body was tampered with after signing', () => {
		const c = signedContract();
		c.body = c.body + ' (and a free yacht)';
		assert.equal(verifyContract(c), false);
	});

	it('fails when the signer name was swapped', () => {
		const c = signedContract();
		c.signer_name = 'Mallory';
		assert.equal(verifyContract(c), false);
	});

	it('fails when the hash is missing or corrupt', () => {
		const a = signedContract();
		a.signature_hash = null;
		assert.equal(verifyContract(a), false);
		const b = signedContract();
		b.signature_hash = '0'.repeat(64);
		assert.equal(verifyContract(b), false);
	});

	it('fails for non-signed statuses', () => {
		for (const status of [CONTRACT_DRAFT, CONTRACT_SENT, 'void', null, undefined]) {
			assert.equal(verifyContract({ ...signedContract(), status }), false, String(status));
		}
	});

	it('fails on null / malformed input without throwing', () => {
		assert.equal(verifyContract(null), false);
		assert.equal(verifyContract(undefined), false);
		assert.equal(verifyContract({}), false);
	});
});

describe('verifyContract — the Postgres round-trip (PR #76)', () => {
	it('a hash signed with an ISO-Z timestamp verifies against the Postgres-formatted signed_at', () => {
		// signContract hashes signedAt = new Date().toISOString() ("...Z")
		// and stores that string into a timestamptz column. Postgres hands
		// it back as "2026-10-10T14:26:00.123+00:00". Before the fix,
		// verifyContract re-hashed the DB string verbatim and could NEVER
		// match — every genuine certificate declared VERIFICATION FAILED.
		const signedAtIsoZ = '2026-10-10T14:26:00.123Z';
		const hash = computeSignatureHash({ ...BASE, signedAt: signedAtIsoZ });
		const fromDb = {
			id: BASE.id,
			body: BASE.body,
			status: CONTRACT_SIGNED,
			signer_name: BASE.signerName,
			signer_email: BASE.signerEmail,
			signed_at: '2026-10-10T14:26:00.123+00:00',
			signature_hash: hash
		};
		assert.equal(verifyContract(fromDb), true);
	});
	it('still fails closed on tampering and on unparseable timestamps', () => {
		const hash = computeSignatureHash({ ...BASE, signedAt: '2026-10-10T14:26:00.123Z' });
		const fromDb = {
			id: BASE.id,
			body: BASE.body + ' (edited)',
			status: CONTRACT_SIGNED,
			signer_name: BASE.signerName,
			signer_email: BASE.signerEmail,
			signed_at: '2026-10-10T14:26:00.123+00:00',
			signature_hash: hash
		};
		assert.equal(verifyContract(fromDb), false);
		assert.equal(verifyContract({ ...fromDb, body: BASE.body, signed_at: 'not-a-date' }), false);
	});
});
