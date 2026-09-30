// tests/money-loop.test.mjs
//
// Money-loop unit tests. Pure logic only — no database, no network, no
// Stripe. Run with: npm test  (node --test tests/)
//
// The database half of the money loop (migration 007's apply_invoice_payment
// RPC) is covered by scripts/test-007.sql, which runs in the Supabase SQL
// editor AFTER 007 is applied.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	TAKE_RATE_BPS,
	FOUNDING_TAKE_RATE_BPS,
	takeRateBpsForAgency,
	applicationFeeFor,
	INVOICE_STATUSES,
	canTransitionInvoice
} from '../src/lib/billing.js';

import { classifyCheckoutEvent } from '../src/lib/connectWebhook.js';

describe('invoice state machine', () => {
	it('defines exactly the five known statuses', () => {
		assert.deepEqual([...INVOICE_STATUSES].sort(), ['draft', 'overdue', 'paid', 'sent', 'void']);
	});

	it('allows draft -> sent and draft -> void', () => {
		assert.equal(canTransitionInvoice('draft', 'sent'), true);
		assert.equal(canTransitionInvoice('draft', 'void'), true);
	});

	it('allows sent -> paid, sent -> overdue, sent -> void', () => {
		assert.equal(canTransitionInvoice('sent', 'paid'), true);
		assert.equal(canTransitionInvoice('sent', 'overdue'), true);
		assert.equal(canTransitionInvoice('sent', 'void'), true);
	});

	it('allows overdue -> paid and overdue -> void', () => {
		assert.equal(canTransitionInvoice('overdue', 'paid'), true);
		assert.equal(canTransitionInvoice('overdue', 'void'), true);
	});

	it('treats paid and void as terminal — nothing leaves them', () => {
		for (const from of ['paid', 'void']) {
			for (const to of INVOICE_STATUSES) {
				assert.equal(canTransitionInvoice(from, to), false, `${from} -> ${to}`);
			}
		}
	});

	it('rejects draft -> paid (an invoice must be sent before it can be paid)', () => {
		assert.equal(canTransitionInvoice('draft', 'paid'), false);
	});

	it('rejects unknown statuses safely', () => {
		assert.equal(canTransitionInvoice('bogus', 'paid'), false);
		assert.equal(canTransitionInvoice('sent', 'bogus'), false);
	});
});

describe('take rate resolution', () => {
	it('charges the standard 3% by default', () => {
		assert.equal(TAKE_RATE_BPS.standard, 300);
		assert.equal(takeRateBpsForAgency(null), 300);
		assert.equal(takeRateBpsForAgency(undefined), 300);
		assert.equal(takeRateBpsForAgency({}), 300);
	});

	it('charges white-label plans 2%', () => {
		assert.equal(TAKE_RATE_BPS.whitelabel, 200);
		assert.equal(takeRateBpsForAgency({ plan: 'whitelabel' }), 200);
	});

	it('pins founding studios at their founding rate forever', () => {
		assert.equal(FOUNDING_TAKE_RATE_BPS, 300);
		assert.equal(takeRateBpsForAgency({ is_founding: true, founding_take_rate_bps: 300 }), 300);
		// Even if the platform later raises the standard rate, founding stays.
		assert.equal(
			takeRateBpsForAgency({ is_founding: true, founding_take_rate_bps: 300, plan: 'whitelabel' }),
			300
		);
	});

	it('falls back to the founding default when the pinned rate is missing', () => {
		assert.equal(takeRateBpsForAgency({ is_founding: true }), FOUNDING_TAKE_RATE_BPS);
	});
});

describe('application fee math', () => {
	it('computes 3% of a $1,000 invoice as $30.00', () => {
		assert.equal(applicationFeeFor(100000, 300), 3000);
	});

	it('computes 2% for white-label', () => {
		assert.equal(applicationFeeFor(100000, 200), 2000);
	});

	it('rounds to the nearest cent', () => {
		// 333 cents * 3% = 9.99 -> 10
		assert.equal(applicationFeeFor(333, 300), 10);
	});

	it('returns 0 for non-positive or non-numeric amounts', () => {
		assert.equal(applicationFeeFor(0, 300), 0);
		assert.equal(applicationFeeFor(-500, 300), 0);
		assert.equal(applicationFeeFor(NaN, 300), 0);
	});
});

describe('webhook event classification', () => {
	const baseSession = (overrides = {}) => ({
		metadata: { invoice_id: 'inv-1', project_id: 'proj-1' },
		amount_total: 100000,
		...overrides
	});
	const baseInvoice = (overrides = {}) => ({
		id: 'inv-1',
		project_id: 'proj-1',
		status: 'sent',
		amount_cents: 100000,
		stripe_connected_account_id: 'acct_123',
		...overrides
	});
	const classify = (session, invoice, eventAccount = 'acct_123') =>
		classifyCheckoutEvent({ session, eventAccount, invoice });

	it('applies a fully valid payment', () => {
		assert.deepEqual(classify(baseSession(), baseInvoice()), { action: 'apply' });
	});

	it('applies an overdue invoice too', () => {
		assert.deepEqual(classify(baseSession(), baseInvoice({ status: 'overdue' })), {
			action: 'apply'
		});
	});

	it('ignores events with missing invoice metadata (never claims them)', () => {
		for (const session of [
			baseSession({ metadata: null }),
			baseSession({ metadata: {} }),
			baseSession({ metadata: { invoice_id: 'inv-1' } }),
			baseSession({ metadata: { project_id: 'proj-1' } })
		]) {
			const d = classify(session, baseInvoice());
			assert.equal(d.action, 'ignore');
			assert.equal(d.reason, 'missing invoice metadata');
		}
	});

	it('ignores events for unknown invoices', () => {
		const d = classify(baseSession(), null);
		assert.equal(d.action, 'ignore');
		assert.equal(d.reason, 'invoice not found');
	});

	it('ignores events from the wrong connected account', () => {
		const d = classify(baseSession(), baseInvoice(), 'acct_attacker');
		assert.equal(d.action, 'ignore');
		assert.equal(d.reason, 'account mismatch');
	});

	it('ignores underpayments and overpayments alike', () => {
		for (const amount_total of [99999, 100001, 0, null]) {
			const d = classify(baseSession({ amount_total }), baseInvoice());
			assert.equal(d.action, 'ignore', `amount_total=${amount_total}`);
			assert.equal(d.reason, 'amount mismatch');
		}
	});

	it('treats an already-paid invoice as a no-op, not an error', () => {
		const d = classify(baseSession(), baseInvoice({ status: 'paid' }));
		assert.equal(d.action, 'noop');
		assert.equal(d.reason, 'already paid');
	});

	it('ignores invoices that are not payable (draft, void)', () => {
		for (const status of ['draft', 'void']) {
			const d = classify(baseSession(), baseInvoice({ status }));
			assert.equal(d.action, 'ignore', `status=${status}`);
			assert.match(d.reason, /not payable/);
		}
	});

	it('applies when session and invoice milestone ids agree', () => {
		const session = baseSession({ metadata: { invoice_id: 'inv-1', project_id: 'proj-1', milestone_id: 'ms-1' } });
		const d = classify(session, baseInvoice({ milestone_id: 'ms-1' }));
		assert.deepEqual(d, { action: 'apply' });
	});

	it('ignores when the session milestone id contradicts the invoice row', () => {
		const session = baseSession({ metadata: { invoice_id: 'inv-1', project_id: 'proj-1', milestone_id: 'ms-attacker' } });
		const d = classify(session, baseInvoice({ milestone_id: 'ms-1' }));
		assert.equal(d.action, 'ignore');
		assert.equal(d.reason, 'milestone mismatch');
	});

	it('tolerates pre-milestone sessions that carry no milestone id', () => {
		const d = classify(baseSession(), baseInvoice({ milestone_id: 'ms-1' }));
		assert.deepEqual(d, { action: 'apply' });
	});
});
