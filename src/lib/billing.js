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
 * Resolve the take rate for an agency row — the ONE rate root for
 * the whole platform: the invoice fee stamper, the Payouts panel,
 * the /payouts page, and the admin drill-down all read this
 * function, so the fee a studio is shown is the fee it is charged.
 *
 * The PLAN TIER evaluates first (Joshua's ruling, 2026-11-01): a
 * White-Label studio's rate is its tier's 200 — a founder who
 * upgrades to White-Label pays for that tier and gets the tier's
 * transaction fee; the premium tier rate overrides the baseline
 * founding rate. (Before the ruling the founding branch shadowed
 * the tier, so panels displayed 2% logic nowhere and charged 3% —
 * and a display-only patch would have stated 2% while charging
 * 3%: a financial desync, rejected on sight.)
 *
 * On the standard tiers the founding pin still holds: founding
 * studios are pinned at their founding rate forever — a later
 * platform rate rise must never move them. The founding figure
 * itself survives as the Billing badge's status marker, read from
 * the row at the settings server; it is not a fee source.
 *
 * @param {{ is_founding?: boolean, founding_take_rate_bps?: number | null, plan?: string | null } | null | undefined} agency
 * @returns {number} basis points
 */
export function takeRateBpsForAgency(agency) {
	if (!agency) return TAKE_RATE_BPS.standard;
	if (agency.plan === 'whitelabel') return TAKE_RATE_BPS.whitelabel;
	if (agency.is_founding) {
		return agency.founding_take_rate_bps ?? FOUNDING_TAKE_RATE_BPS;
	}
	return TAKE_RATE_BPS.standard;
}

/**
 * The Founding status marker's label (Ruling 3: studio seat only) —
 * the text of the Settings Membership badge and the app-shell header
 * pill. Reads the FOUNDING figure (the pinned founding rate, or the
 * founding default), never the tier-first effective rate: after the
 * 2026-11-01 founder-upgrade ruling, a Founding White-Label studio
 * is CHARGED 2% while its founding lock — what this marker states —
 * remains the founding figure. Null for non-founding studios, which
 * is what keeps the pill off their shells.
 *
 * @param {{ is_founding?: boolean, founding_take_rate_bps?: number | null } | null | undefined} agency
 * @returns {string | null}
 */
export function foundingPillLabel(agency) {
	if (!agency?.is_founding) return null;
	const bps = agency.founding_take_rate_bps ?? FOUNDING_TAKE_RATE_BPS;
	const pct = (bps / 100).toFixed(2).replace(/\.?0+$/, '');
	return `Founding Studio · ${pct}% locked for life`;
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
