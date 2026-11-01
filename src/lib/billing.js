// src/lib/billing.js
//
// Client-safe billing math. No secrets here — take rates are public pricing.
//
// Take model: the studio is the merchant of record on their own Stripe
// Connect account. Every client charge carries an application fee to the
// Mise platform account. Rates in basis points (300 = 3%).
export const TAKE_RATE_BPS = {
	standard: 300,
	whitelabel: 200
};

export const FOUNDING_TAKE_RATE_BPS = 300;

/**
 * Resolve the take rate for an agency row.
 * Founding studios are pinned at their founding rate forever — a later
 * platform rate rise must never move them. Everyone else pays the plan rate.
 *
 * @param {{ is_founding?: boolean, founding_take_rate_bps?: number | null, plan?: string | null } | null | undefined} agency
 * @returns {number} basis points
 */
export function takeRateBpsForAgency(agency) {
	if (!agency) return TAKE_RATE_BPS.standard;
	if (agency.is_founding) {
		return agency.founding_take_rate_bps ?? FOUNDING_TAKE_RATE_BPS;
	}
	return agency.plan === 'whitelabel' ? TAKE_RATE_BPS.whitelabel : TAKE_RATE_BPS.standard;
}

/**
 * The plan tier's own take rate — the rate the PAYOUTS surfaces
 * state (W3-2 walk Finding 4, 2026-10-31). Payouts answers "what
 * does my plan take on client payments": White-Label's tier rate is
 * 2%, every other tier's is the standard 3%. The founding lock is a
 * separate Billing fact (it renders on the Billing badge via
 * takeRateBpsForAgency); it is never the Payouts rate, and reading
 * it here was the cross-contamination the walk caught — a founding
 * White-Label studio's Payouts panel showed the founding 3% where
 * its tier's 2% belongs.
 *
 * @param {string | null | undefined} plan
 * @returns {number} basis points
 */
export function tierTakeRateBps(plan) {
	return plan === 'whitelabel' ? TAKE_RATE_BPS.whitelabel : TAKE_RATE_BPS.standard;
}

/**
 * Application fee in cents for a charge, rounded to the nearest cent.
 * @param {number} amountCents
 * @param {number} bps
 */
export function applicationFeeFor(amountCents, bps) {
	if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
	if (!Number.isFinite(bps) || bps < 0) return 0;
	return Math.round((amountCents * bps) / 10000);
}

/** @param {number} cents */
export function formatCents(cents, currency = 'USD') {
	return new Intl.NumberFormat('en-US', {
		style: 'currency',
		currency,
		minimumFractionDigits: 2
	}).format(cents / 100);
}

export const INVOICE_STATUSES = ['draft', 'sent', 'paid', 'overdue', 'void', 'refunded', 'disputed'];

// ---------------------------------------------------------------------------
// Dunning ladder (migration 026).
//
// Four escalating touches, driven by the invoice-reminders sweep. The late
// fee is applied ONCE — at touch index DUNNING_FEE_TOUCH — and never
// compounds. The fee raises invoices.amount_cents, so applicationFeeFor()
// automatically covers it: the take applies to late fees as invoice revenue.
// ---------------------------------------------------------------------------

/** Late fee: 5% of the invoice, one time. Basis points (500 = 5%). */
export const LATE_FEE_BPS = 500;

/** 0-based touch index at which the late fee is applied (the 3rd touch). */
export const DUNNING_FEE_TOUCH = 2;

/** Total dunning touches before the debt goes cold (then studio escalation). */
export const DUNNING_MAX_TOUCHES = 4;

/**
 * One-time late fee in cents. Pure: never compounds, never negative.
 * @param {number} amountCents invoice amount before the fee
 * @param {number} [bps] override rate, defaults to LATE_FEE_BPS
 */
export function lateFeeFor(amountCents, bps = LATE_FEE_BPS) {
	if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
	if (!Number.isFinite(bps) || bps <= 0) return 0;
	return Math.round((amountCents * bps) / 10000);
}

/**
 * Decide what the sweep should do for this touch. Pure — the sweep applies it.
 * @param {{ reminderCount?: number | null, lateFeeCents?: number | null }} inv
 * @returns {{ touch: number, applyFee: boolean }} touch is 0-based; applyFee
 *   is true only on the fee touch AND only when no fee was applied before
 *   (idempotent: a re-run can never double-charge the fee).
 */
export function dunningTouchFor(inv) {
	const touch = Math.max(0, inv?.reminderCount ?? 0);
	const applyFee = touch === DUNNING_FEE_TOUCH && !((inv?.lateFeeCents ?? 0) > 0);
	return { touch, applyFee };
}

/**
 * Fee-race shape: the client completed a Checkout Session created BEFORE the
 * dunning late fee landed, so the paid amount equals the pre-fee subtotal.
 * The session is the quote the client agreed to — honoring it (waiving the
 * fee) is the only defensible reconciliation; the alternative is a charged
 * but unapplied payment. Pure.
 * @param {{ paidCents?: number | null, amountCents?: number | null, lateFeeCents?: number | null }} p
 * @returns {boolean} true only for the exact pre-fee-subtotal shape
 */
export function isFeeRacePayment({ paidCents, amountCents, lateFeeCents }) {
	return (
		typeof paidCents === 'number' &&
		typeof amountCents === 'number' &&
		typeof lateFeeCents === 'number' &&
		Number.isFinite(paidCents) &&
		Number.isFinite(amountCents) &&
		Number.isFinite(lateFeeCents) &&
		lateFeeCents > 0 &&
		paidCents === amountCents - lateFeeCents
	);
}

/**
 * Legal status transitions for the invoice state machine.
 * Paid is terminal for the STUDIO's actions (there is no un-pay button) —
 * only the money loop itself moves it: a full refund or a lost dispute
 * flips paid -> refunded, an opened dispute flips paid -> disputed.
 * @param {string} from
 * @param {string} to
 */
export function canTransitionInvoice(from, to) {
	/** @type {Record<string, string[]>} */
	const allowed = {
		draft: ['sent', 'void'],
		sent: ['paid', 'overdue', 'void'],
		overdue: ['paid', 'void'],
		paid: ['refunded', 'disputed'],
		disputed: ['paid', 'refunded'],
		refunded: [],
		void: []
	};
	return (allowed[from] ?? []).includes(to);
}

/**
 * Whole days between an invoice's due date and now — or null when the
 * due date is missing or unparseable. A null due_at is a legitimate
 * state ("due on receipt": issueInvoice's dueAt defaults to null), and
 * callers must render "overdue" WITHOUT a day count in that case.
 * (2026-10-13 defect D2: the dashboard's action items ran this math on
 * a null due_at — new Date(null) is the epoch, so the studio saw
 * "Invoice overdue 20739 days", literally the days since 1970-01-01.)
 * Future due dates clamp to 0.
 * @param {string | null | undefined} dueAt ISO date/timestamp
 * @param {number} [nowMs] injectable for tests
 * @returns {number | null}
 */
export function daysOverdue(dueAt, nowMs = Date.now()) {
	if (!dueAt) return null;
	const dueMs = new Date(dueAt).getTime();
	if (!Number.isFinite(dueMs)) return null;
	return Math.max(0, Math.floor((nowMs - dueMs) / 86400000));
}
