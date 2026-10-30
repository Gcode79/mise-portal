// src/lib/payouts.js
//
// Pure shaping for the studio Payouts view (W2-3). The page reads the
// studio's OWN Stripe Connect (Express) account — balance + payout
// list, via the platform key with the Stripe-Account header — and
// this module turns Stripe's shapes into the view's numbers, so the
// math is testable and the page is a thin render.
//
// The money truth this view must never blur: these are the studio's
// earnings from THEIR clients (destination charges; Mise never holds
// client money). Payout amounts are what Stripe sends the studio's
// bank, net of Stripe's fees and Mise's platform fee. This is the
// Payouts side of the Billing/Payouts split — what the studio pays
// Mise (subscription) lives on the Billing side, in Settings.

const IN_FLIGHT = new Set(['pending', 'in_transit']);

/** @param {any} bucket @returns {number} */
const sumBucket = (bucket) => (bucket ?? []).reduce((/** @type {number} */ s, /** @type {any} */ b) => s + (b.amount ?? 0), 0);

/**
 * Balance per currency: available (ready to pay out) + pending
 * (cleared charges not yet payable).
 * @param {any} balance Stripe balance object for the connected account
 * @returns {Array<{ currency: string, availableCents: number, pendingCents: number }>}
 */
export function balanceByCurrency(balance) {
	/** @type {Map<string, { currency: string, availableCents: number, pendingCents: number }>} */
	const byCurrency = new Map();
	const ensure = (/** @type {string} */ currency) => {
		if (!byCurrency.has(currency)) byCurrency.set(currency, { currency, availableCents: 0, pendingCents: 0 });
		return /** @type {{ currency: string, availableCents: number, pendingCents: number }} */ (byCurrency.get(currency));
	};
	for (const b of balance?.available ?? []) ensure(b.currency).availableCents += b.amount ?? 0;
	for (const b of balance?.pending ?? []) ensure(b.currency).pendingCents += b.amount ?? 0;
	return [...byCurrency.values()];
}

/**
 * @param {any[]} payouts Stripe payout list (newest first, as the API returns)
 * @returns {{
 *   rows: Array<{ id: string, amountCents: number, currency: string, status: string, createdAt: string | null, arrivalDate: string | null }>,
 *   inFlightCents: number, paidTotalCents: number, failedCount: number,
 *   nextArrival: string | null
 * }}
 */
export function summarizePayouts(payouts) {
	const list = payouts ?? [];
	const rows = list.map((p) => ({
		id: p.id,
		amountCents: p.amount ?? 0,
		currency: p.currency ?? 'usd',
		status: p.status ?? 'unknown',
		createdAt: p.created ? new Date(p.created * 1000).toISOString() : null,
		arrivalDate: p.arrival_date ? new Date(p.arrival_date * 1000).toISOString() : null
	}));
	let inFlightCents = 0;
	let paidTotalCents = 0;
	let failedCount = 0;
	/** @type {string | null} */
	let nextArrival = null;
	for (const r of rows) {
		if (IN_FLIGHT.has(r.status)) {
			inFlightCents += r.amountCents;
			if (r.arrivalDate && (!nextArrival || r.arrivalDate < nextArrival)) nextArrival = r.arrivalDate;
		} else if (r.status === 'paid') {
			paidTotalCents += r.amountCents;
		} else if (r.status === 'failed') {
			failedCount += 1;
		}
	}
	return { rows, inFlightCents, paidTotalCents, failedCount, nextArrival };
}

/**
 * The studio's payout schedule in plain words, from the account's
 * own settings — derived, never assumed.
 * @param {any} account Stripe account object
 * @returns {string | null}
 */
export function payoutScheduleLabel(account) {
	const schedule = account?.settings?.payouts?.schedule;
	if (!schedule?.interval) return null;
	const delay = typeof schedule.delay_days === 'number' ? schedule.delay_days : null;
	const base =
		schedule.interval === 'daily'
			? 'Payouts run daily'
			: schedule.interval === 'weekly'
				? `Payouts run weekly${schedule.weekly_anchor ? ` (${schedule.weekly_anchor})` : ''}`
				: schedule.interval === 'monthly'
					? `Payouts run monthly${schedule.monthly_anchor ? ` (day ${schedule.monthly_anchor})` : ''}`
					: schedule.interval === 'manual'
						? 'Payouts are manual on this account'
						: `Payouts run ${schedule.interval}`;
	return delay !== null && schedule.interval !== 'manual'
		? `${base}, about ${delay} day${delay === 1 ? '' : 's'} after a payment clears.`
		: `${base}.`;
}
