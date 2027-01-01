// tests/invoice-duplicate-guard.test.mjs — one open invoice per
// milestone. Migration 014's partial unique index
// (invoices_active_milestone_uidx on milestone_id WHERE status IN
// ('sent','overdue')) makes double-billing impossible at the DB
// layer; its comment promises "the app checks first and returns the
// friendly error". issueInvoice now does both halves:
//   1. pre-check: an open invoice for the milestone -> curated error
//      (closes the realistic double-click/retry vector with words,
//      not a constraint name);
//   2. loser's translation: a concurrent insert that hits the index
//      throws the same curated error (mirrors retainer-create).
// Without both, the race loser saw generic 'invoice issue failed.'
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

describe('milestone duplicate-invoice guard', () => {
	it('pre-checks for an open invoice on the milestone before inserting', async () => {
		const src = await readFile(new URL('../src/lib/invoices.js', import.meta.url), 'utf8');
		assert.match(src, /\.eq\('milestone_id', milestoneId\)\s*\.\s*in\('status', \['sent', 'overdue'\]\)/);
		assert.match(src, /This milestone already has an open invoice\. Collect it or void it before issuing another\./);
	});

	it('translates the partial-unique-index violation into the same friendly error', async () => {
		const src = await readFile(new URL('../src/lib/invoices.js', import.meta.url), 'utf8');
		assert.match(src, /invoices_active_milestone_uidx/);
		assert.match(src, /milestoneId && \/invoices_active_milestone_uidx\/i\.test\(error\.message/);
	});
});
