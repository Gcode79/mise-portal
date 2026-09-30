// tests/dunning.test.mjs
//
// Dunning ladder tests. Pure logic — no database, no network, no SvelteKit.
// Run with: npm test  (node --test tests/)
//
// Covers: late-fee math, the take applying to late fees (fee raises
// amount_cents, which is what applicationFeeFor reads), touch/fee
// idempotency, and the four escalating email templates. The DB half
// (migration 026 columns + flag_dunning_recovery trigger) is verified by the
// deploy prompt's Phase 1 checks, which re-list the schema and exercise the
// trigger on a scratch invoice.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	LATE_FEE_BPS,
	DUNNING_FEE_TOUCH,
	DUNNING_MAX_TOUCHES,
	lateFeeFor,
	dunningTouchFor,
	isFeeRacePayment,
	applicationFeeFor,
	TAKE_RATE_BPS
} from '../src/lib/billing.js';

import { buildDunningEmail } from '../src/lib/emailContent.js';

const project = { id: 'proj-123', project_name: 'Brand Sprint', client_email: 'client@example.com' };
const agency = { studio_name: 'Studio One', plan: 'studio', hide_mise_branding: false };
const baseUrl = 'https://miseportal.com';

describe('lateFeeFor', () => {
	it('charges 5% of the invoice, rounded to the cent', () => {
		assert.equal(lateFeeFor(10000), 500); // $100.00 -> $5.00
		assert.equal(lateFeeFor(1001), 50); // $10.01 -> $0.50 (50.05 rounds down)
		assert.equal(lateFeeFor(999), 50); // $9.99 -> $0.50 (49.95 rounds up)
	});

	it('is 500 basis points', () => {
		assert.equal(LATE_FEE_BPS, 500);
	});

	it('returns 0 for zero, negative, or non-numeric amounts', () => {
		assert.equal(lateFeeFor(0), 0);
		assert.equal(lateFeeFor(-500), 0);
		assert.equal(lateFeeFor(NaN), 0);
	});

	it('accepts an explicit rate override', () => {
		assert.equal(lateFeeFor(10000, 1000), 1000);
	});
});

describe('take applies to late fees', () => {
	it('the application fee is computed on the fee-inclusive total', () => {
		const amount = 10000;
		const fee = lateFeeFor(amount);
		const takeBefore = applicationFeeFor(amount, TAKE_RATE_BPS.standard);
		const takeAfter = applicationFeeFor(amount + fee, TAKE_RATE_BPS.standard);
		assert.equal(takeBefore, 300);
		assert.equal(takeAfter, 315); // 3% of $105.00
		assert.ok(takeAfter > takeBefore, 'take must cover the late fee as invoice revenue');
	});

	it('holds for the white-label rate too', () => {
		const amount = 20000;
		const fee = lateFeeFor(amount);
		assert.equal(applicationFeeFor(amount + fee, TAKE_RATE_BPS.whitelabel), 420); // 2% of $210.00
	});
});

describe('dunningTouchFor', () => {
	it('maps reminder counts to 0-based touches without applying the fee', () => {
		assert.deepEqual(dunningTouchFor({ reminderCount: 0, lateFeeCents: 0 }), { touch: 0, applyFee: false });
		assert.deepEqual(dunningTouchFor({ reminderCount: 1, lateFeeCents: 0 }), { touch: 1, applyFee: false });
		assert.deepEqual(dunningTouchFor({ reminderCount: 3, lateFeeCents: 500 }), { touch: 3, applyFee: false });
	});

	it('applies the fee exactly once, on the fee touch', () => {
		assert.equal(DUNNING_FEE_TOUCH, 2);
		assert.deepEqual(dunningTouchFor({ reminderCount: 2, lateFeeCents: 0 }), { touch: 2, applyFee: true });
	});

	it('is idempotent: a re-run never double-applies the fee', () => {
		// Fee already on the invoice (e.g. a concurrent sweep won the race).
		assert.deepEqual(dunningTouchFor({ reminderCount: 2, lateFeeCents: 500 }), {
			touch: 2,
			applyFee: false
		});
	});

	it('treats missing counts as touch 0', () => {
		assert.deepEqual(dunningTouchFor({}), { touch: 0, applyFee: false });
		assert.deepEqual(dunningTouchFor(null), { touch: 0, applyFee: false });
	});

	it('caps at four touches before cold-debt escalation', () => {
		assert.equal(DUNNING_MAX_TOUCHES, 4);
	});
});

describe('buildDunningEmail', () => {
	const invoice = { amount_cents: 10500, late_fee_cents: 500, due_at: '2026-10-15' };

	it('produces four distinct, escalating subjects', () => {
		const subjects = [0, 1, 2, 3].map((stage) =>
			buildDunningEmail({ stage, project, agency, invoice, baseUrl }).subject
		);
		assert.equal(new Set(subjects).size, 4, 'each touch must read differently in the inbox');
		assert.match(subjects[0], /friendly reminder/i);
		assert.match(subjects[1], /second notice/i);
		assert.match(subjects[2], /late fee applied/i);
		assert.match(subjects[3], /final notice/i);
	});

	it('warns about the fee at stage 1 and itemizes it at stage 2', () => {
		const stage1 = buildDunningEmail({ stage: 1, project, agency, invoice, baseUrl });
		assert.match(stage1.body, /5% late fee will be added/i);

		const stage2 = buildDunningEmail({ stage: 2, project, agency, invoice, baseUrl });
		assert.match(stage2.body, /Subtotal: \$100\.00/);
		assert.match(stage2.body, /Late fee \(5%\): \$5\.00/);
		assert.match(stage2.body, /New total due: \$105\.00/);
	});

	it('keeps copy and math in sync: the fee percentage comes from the caller', () => {
		// If the rate ever changes, the sweep passes the new LATE_FEE_BPS and
		// the copy follows — they cannot drift apart.
		const custom = buildDunningEmail({ stage: 1, project, agency, invoice, baseUrl, lateFeeBps: 1000 });
		assert.match(custom.body, /10% late fee will be added/i);
	});

	it('white-labels the sender on the White-Label plan only', () => {
		const wl = buildDunningEmail({
			stage: 0,
			project,
			agency: { studio_name: 'Acme Studio', plan: 'whitelabel', hide_mise_branding: true },
			invoice,
			baseUrl
		});
		assert.equal(wl.fromName, 'Acme Studio');
		assert.ok(!wl.body.includes('Powered by Mise'));

		const standard = buildDunningEmail({ stage: 0, project, agency, invoice, baseUrl });
		assert.equal(standard.fromName, 'Mise Portal');
		assert.ok(standard.body.includes('Powered by Mise'));
	});

	it('always links the client portal pay tab', () => {
		for (const stage of [0, 1, 2, 3]) {
			const { body } = buildDunningEmail({ stage, project, agency, invoice, baseUrl });
			assert.match(body, /https:\/\/miseportal\.com\/project\/proj-123\?tab=invoices/);
		}
	});
});

describe('isFeeRacePayment', () => {
	it('detects the exact pre-fee-subtotal shape', () => {
		// $100 invoice + $5 fee = $105 amount_cents; client paid the $100 quote.
		assert.equal(isFeeRacePayment({ paidCents: 10000, amountCents: 10500, lateFeeCents: 500 }), true);
	});

	it('rejects a full fee-inclusive payment (normal path, not a race)', () => {
		assert.equal(isFeeRacePayment({ paidCents: 10500, amountCents: 10500, lateFeeCents: 500 }), false);
	});

	it('rejects when no fee was applied', () => {
		assert.equal(isFeeRacePayment({ paidCents: 10000, amountCents: 10000, lateFeeCents: 0 }), false);
	});

	it('rejects overpayments and unrelated underpayments', () => {
		assert.equal(isFeeRacePayment({ paidCents: 11000, amountCents: 10500, lateFeeCents: 500 }), false);
		assert.equal(isFeeRacePayment({ paidCents: 9000, amountCents: 10500, lateFeeCents: 500 }), false);
	});

	it('rejects non-finite / missing inputs instead of throwing', () => {
		assert.equal(isFeeRacePayment({ paidCents: null, amountCents: 10500, lateFeeCents: 500 }), false);
		assert.equal(isFeeRacePayment({ paidCents: 10000, amountCents: undefined, lateFeeCents: 500 }), false);
		assert.equal(isFeeRacePayment({}), false);
	});
});
