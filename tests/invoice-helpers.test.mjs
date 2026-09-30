// tests/invoice-helpers.test.mjs
//
// Unit tests for the pure invoice helpers added by the 2026-09-30 UX batch:
// matchFailedLiveInvoices() (failure-banner scoping) — no database, no
// network. Run with: npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { matchFailedLiveInvoices } from '../src/lib/invoices.js';

describe('matchFailedLiveInvoices', () => {
	it('matches a live invoice to its failure activity by the 8-char prefix', () => {
		const id = 'a1b2c3d4-0000-4000-8000-000000000000';
		const descs = [`A payment attempt failed for invoice ${id.slice(0, 8)}… — no files were released.`];
		assert.deepEqual(matchFailedLiveInvoices([id], descs), [id]);
	});

	it('ignores failures for invoices that are no longer live', () => {
		const live = 'a1b2c3d4-0000-4000-8000-000000000000';
		const paid = 'deadbeef-0000-4000-8000-000000000000';
		const descs = [`A payment attempt failed for invoice ${paid.slice(0, 8)}… — no files were released.`];
		// paid is not in the live list, so nothing matches.
		assert.deepEqual(matchFailedLiveInvoices([live], descs), []);
	});

	it('returns empty when there are no failure activities', () => {
		const id = 'a1b2c3d4-0000-4000-8000-000000000000';
		assert.deepEqual(matchFailedLiveInvoices([id], []), []);
	});

	it('handles multiple invoices and multiple activities', () => {
		const a = 'aaaaaaaa-0000-4000-8000-000000000000';
		const b = 'bbbbbbbb-0000-4000-8000-000000000000';
		const c = 'cccccccc-0000-4000-8000-000000000000';
		const descs = [
			`A payment attempt failed for invoice ${a.slice(0, 8)}… — no files were released.`,
			`A payment attempt failed for invoice ${c.slice(0, 8)}… — no files were released.`
		];
		assert.deepEqual(matchFailedLiveInvoices([a, b, c], descs), [a, c]);
	});

	it('does not match on a partial prefix', () => {
		const id = 'a1b2c3d4-0000-4000-8000-000000000000';
		// Only 7 chars of the id — not a match the RPC would write.
		const descs = [`A payment attempt failed for invoice ${id.slice(0, 7)}… — no files were released.`];
		assert.deepEqual(matchFailedLiveInvoices([id], descs), []);
	});

	it('tolerates null/undefined inputs', () => {
		assert.deepEqual(matchFailedLiveInvoices(null, null), []);
		assert.deepEqual(matchFailedLiveInvoices(undefined, [null]), []);
	});
});
