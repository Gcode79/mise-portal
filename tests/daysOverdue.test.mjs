// tests/daysOverdue.test.mjs
// Regression pin for defect D2 (2026-10-13): "Invoice overdue 20739
// days" on the studio dashboard. Root cause: invoices issued without a
// due date carry due_at = NULL (a legitimate "due on receipt" state);
// the action-items computation ran new Date(null) = epoch 0 through the
// day math and printed the days since 1970-01-01 (20739 on 2026-10-13,
// verified arithmetically). daysOverdue() must return null for missing
// or unparseable due dates so callers render no count.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { daysOverdue } from '../src/lib/billing.js';

const NOW = new Date('2026-10-13T12:00:00Z').getTime();

describe('daysOverdue (defect D2)', () => {
	it('counts whole days past the due date', () => {
		assert.equal(daysOverdue('2026-10-10T12:00:00Z', NOW), 3);
		assert.equal(daysOverdue('2026-09-13T12:00:00Z', NOW), 30);
	});
	it('returns null for a missing due date — never an epoch count', () => {
		assert.equal(daysOverdue(null, NOW), null);
		assert.equal(daysOverdue(undefined, NOW), null);
		assert.equal(daysOverdue('', NOW), null);
	});
	it('returns null for an unparseable due date', () => {
		assert.equal(daysOverdue('not-a-date', NOW), null);
	});
	it('clamps future due dates to 0', () => {
		assert.equal(daysOverdue('2026-10-20T12:00:00Z', NOW), 0);
	});
	it('is 0 on the due day itself', () => {
		assert.equal(daysOverdue('2026-10-13T01:00:00Z', NOW), 0);
	});
	it('reproduces the defect arithmetic as the control case', () => {
		// The old inline math on a null due date, for the record:
		const oldMath = Math.floor((NOW - new Date(/** @type {any} */ (null)).getTime()) / 86400000);
		assert.equal(oldMath, 20739);
	});
});
