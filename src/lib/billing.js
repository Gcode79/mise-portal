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
