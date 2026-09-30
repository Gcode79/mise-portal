// tests/retainers.test.mjs
//
// Retainer / recurring invoices tests. Pure logic — no database, no network,
// no SvelteKit. Run with: npm test  (node --test tests/)
//
// Covers: monthly schedule math (month-end clamping, year rollover, leap
// years), the sweep's run predicate, and the retainer email label. The DB
// half (migration 027 table + indexes, claim-before-issue ordering) is
// verified by the deploy prompt's migration checks; the sweep's guarded
// claim is a single UPDATE ... WHERE next_run_at = <old> and is exercised
// against the real database by the deploy verification.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	RETAINER_DUE_DAYS,
	RETAINER_CADENCE_MONTHLY,
	nextMonthlyRun,
	shouldRunRetainer
} from '$lib/retainers.js';
import { buildInvoiceEmail } from '$lib/emailContent.js';

const iso = (d) => d.toISOString();

describe('nextMonthlyRun', () => {
	it('advances a mid-month date by one month', () => {
		assert.equal(iso(nextMonthlyRun('2026-09-15T10:00:00Z')), '2026-10-15T10:00:00.000Z');
	});

	it('rolls December into January of the next year', () => {
		assert.equal(iso(nextMonthlyRun('2026-12-05T00:00:00Z')), '2027-01-05T00:00:00.000Z');
	});

	it('clamps Jan 31 to Feb 28 in a non-leap year', () => {
		// 2026 is not a leap year.
		assert.equal(iso(nextMonthlyRun('2026-01-31T09:30:00Z')), '2026-02-28T09:30:00.000Z');
	});

	it('clamps Jan 31 to Feb 29 in a leap year', () => {
		// 2028 is a leap year.
		assert.equal(iso(nextMonthlyRun('2028-01-31T09:30:00Z')), '2028-02-29T09:30:00.000Z');
	});

	it('clamps Mar 31 to Apr 30', () => {
		assert.equal(iso(nextMonthlyRun('2026-03-31T00:00:00Z')), '2026-04-30T00:00:00.000Z');
	});

	it('clamps May 31 to Jun 30', () => {
		assert.equal(iso(nextMonthlyRun('2026-05-31T12:00:00Z')), '2026-06-30T12:00:00.000Z');
	});

	it('does not clamp when the target month is longer (Feb 28 -> Mar 28)', () => {
		assert.equal(iso(nextMonthlyRun('2026-02-28T00:00:00Z')), '2026-03-28T00:00:00.000Z');
	});

	it('keeps the wall-clock time across the jump', () => {
		assert.equal(iso(nextMonthlyRun('2026-10-31T23:59:59Z')), '2026-11-30T23:59:59.000Z');
	});

	it('is stable across repeated application (no drift)', () => {
		let d = new Date('2026-01-31T10:00:00Z');
		const seen = [];
		for (let i = 0; i < 14; i++) {
			d = nextMonthlyRun(d);
			seen.push(iso(d));
		}
		// After clamping to Feb 28, subsequent runs stay on the 28th —
		// never drift back to the 31st, never skip a month.
		assert.equal(seen[0], '2026-02-28T10:00:00.000Z');
		assert.equal(seen[1], '2026-03-28T10:00:00.000Z');
		assert.equal(seen[11], '2027-01-28T10:00:00.000Z');
		assert.equal(seen[13], '2027-03-28T10:00:00.000Z');
	});
});

describe('shouldRunRetainer', () => {
	const now = new Date('2026-09-30T12:00:00Z');

	it('runs an active retainer whose next_run_at is past', () => {
		assert.equal(shouldRunRetainer({ status: 'active', next_run_at: '2026-09-30T11:59:59Z' }, now), true);
	});

	it('runs an active retainer whose next_run_at is exactly now', () => {
		assert.equal(shouldRunRetainer({ status: 'active', next_run_at: now.toISOString() }, now), true);
	});

	it('skips an active retainer scheduled for the future', () => {
		assert.equal(shouldRunRetainer({ status: 'active', next_run_at: '2026-10-01T00:00:00Z' }, now), false);
	});

	it('never runs a paused retainer, even when overdue', () => {
		assert.equal(shouldRunRetainer({ status: 'paused', next_run_at: '2026-01-01T00:00:00Z' }, now), false);
	});

	it('never runs a cancelled retainer, even when overdue', () => {
		assert.equal(shouldRunRetainer({ status: 'cancelled', next_run_at: '2026-01-01T00:00:00Z' }, now), false);
	});
});

describe('retainer constants', () => {
	it('v1 is monthly-only', () => {
		assert.equal(RETAINER_CADENCE_MONTHLY, 'monthly');
	});

	it('retainer invoices are due 7 days after issue', () => {
		assert.equal(RETAINER_DUE_DAYS, 7);
	});
});

describe('retainer invoice email label', () => {
	const base = {
		project: { id: 'p1', project_name: 'Brand refresh' },
		agency: { studio_name: 'Studio X' },
		invoice: { amount_cents: 50000, due_at: '2026-10-07T00:00:00Z' },
		baseUrl: 'https://miseportal.com'
	};

	it('includes the retainer label when provided', () => {
		const { body } = buildInvoiceEmail({ ...base, retainerLabel: 'Monthly retainer — Monthly design retainer' });
		assert.match(body, /Monthly retainer — Monthly design retainer/);
	});

	it('omits the label line when not provided (existing behavior unchanged)', () => {
		const { body } = buildInvoiceEmail(base);
		assert.doesNotMatch(body, /Monthly retainer/);
	});

	it('coexists with the milestone label path (milestone wins its own line)', () => {
		const { body } = buildInvoiceEmail({ ...base, milestoneTitle: 'Phase 1' });
		assert.match(body, /Milestone: Phase 1/);
	});
});
