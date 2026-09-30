// tests/accountDeletion.test.mjs
//
// Account deletion policy tests. Pure logic — no database, no network,
// no SvelteKit. Run with: npm test  (node --test tests/)
//
// Covers: the soft-delete predicate, the self-service billing gate, and
// the hard-purge money-records guard. The DB half (migration 030 column +
// index, the soft-delete/restore/purge writes, the hooks login block) is
// verified by the deploy prompt's migration checks and deploy verification.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	isDeleted,
	canSelfDelete,
	purgeRefusal
} from '../src/lib/accountDeletion.js';

describe('isDeleted', () => {
	it('is true only when deleted_at is set', () => {
		assert.equal(isDeleted({ deleted_at: '2026-09-30T00:00:00Z' }), true);
		assert.equal(isDeleted({ deleted_at: null }), false);
		assert.equal(isDeleted({}), false);
		assert.equal(isDeleted(null), false);
		assert.equal(isDeleted(undefined), false);
	});
});

describe('canSelfDelete', () => {
	it('allows deletion with no subscription', () => {
		assert.equal(canSelfDelete({ subscriptionStatus: null }), null);
		assert.equal(canSelfDelete({ subscriptionStatus: undefined }), null);
	});

	it('allows deletion with a dead subscription', () => {
		for (const s of ['canceled', 'past_due', 'incomplete', 'unpaid']) {
			assert.equal(canSelfDelete({ subscriptionStatus: s }), null, s);
		}
	});

	it('blocks deletion while billable so nobody is charged after lockout', () => {
		for (const s of ['active', 'trialing']) {
			const refusal = canSelfDelete({ subscriptionStatus: s });
			assert.match(refusal, /active subscription/i, s);
			assert.match(refusal, /cancel/i, s);
		}
	});
});

describe('purgeRefusal', () => {
	it('allows the purge when no money records exist', () => {
		assert.equal(purgeRefusal({ invoiceCount: 0, retainerCount: 0 }), null);
	});

	it('refuses with counts when invoices exist', () => {
		const refusal = purgeRefusal({ invoiceCount: 3, retainerCount: 0 });
		assert.match(refusal, /3 invoices/);
		assert.match(refusal, /Money records must remain/);
	});

	it('refuses with counts when retainers exist', () => {
		const refusal = purgeRefusal({ invoiceCount: 0, retainerCount: 1 });
		assert.match(refusal, /1 retainer[^s]/);
	});

	it('names both kinds when both exist, with singular/plural right', () => {
		const refusal = purgeRefusal({ invoiceCount: 1, retainerCount: 2 });
		assert.match(refusal, /1 invoice[^s]/);
		assert.match(refusal, /2 retainers/);
	});
});
