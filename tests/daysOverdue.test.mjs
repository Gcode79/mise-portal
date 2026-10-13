// tests/daysOverdue.test.mjs
// Regression pin for the "Invoice overdue 20739 days" defect (2026-10-13):
// a null due_at used to fall through new Date(null) = epoch 0 and produce
// a five-digit day count on the studio dashboard's Action required list.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { daysOverdue } from '../src/lib/billing.js';

const NOW = new Date('2026-10-13T12:00:00Z').getTime();

describe('daysOverdue', () => {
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
});
