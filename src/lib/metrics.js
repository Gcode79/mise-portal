/**
 * SaaS metrics calculations for due diligence tracking.
 * Computes MRR, churn, NRR, and related KPIs from DB + Stripe data.
 * All metrics return 0/null when insufficient data (pre-revenue safe).
 */

/** Monthly prices by plan (in cents). Must match Stripe price IDs. */
export const PLAN_MRR_CENTS = {
	solo: 2900, // $29/mo
	studio: 4900, // $49/mo
	whitelabel: 9900 // $99/mo
};

/**
 * Calculate MRR from active subscriptions.
 * @param {Array<{id?: string, plan: string, subscription_status: string}>} users
 * @param {Map<string, number>} [collectedOverrides] net-collected monthly
 *   cents per user id (Ruling 1) — when a user has an override it replaces
 *   the listed-price basis, so a comped studio contributes 0.
 * @returns {number} MRR in cents
 */
export function calculateMRR(users, collectedOverrides) {
	return users
		.filter((u) => u.subscription_status === 'active' && u.plan in PLAN_MRR_CENTS)
		.reduce(
			(sum, u) =>
				sum + ((u.id ? collectedOverrides?.get(u.id) : undefined) ?? PLAN_MRR_CENTS[/** @type {keyof typeof PLAN_MRR_CENTS} */ (u.plan)] ?? 0),
			0
		);
}

/**
 * Calculate customer churn rate for a period.
 * @param {number} customersStart - customers at period start
 * @param {number} customersLost - customers churned during period
 * @returns {number|null} churn rate as decimal (0.05 = 5%), null if no data
 */
export function calculateChurnRate(customersStart, customersLost) {
	if (!customersStart || customersStart === 0) return null;
	return customersLost / customersStart;
}

/**
 * Calculate Net Revenue Retention.
 * NRR = (Starting MRR + Expansion - Contraction - Churned) / Starting MRR
 * @param {number} startMRR - MRR at period start (cents)
 * @param {number} expansionMRR - expansion revenue (cents)
 * @param {number} contractionMRR - contraction from downgrades (cents)
 * @param {number} churnedMRR - MRR lost to churn (cents)
 * @returns {number|null} NRR as decimal (1.05 = 105%), null if no data
 */
export function calculateNRR(startMRR, expansionMRR, contractionMRR, churnedMRR) {
	if (!startMRR || startMRR === 0) return null;
	return (startMRR + expansionMRR - contractionMRR - churnedMRR) / startMRR;
}

/**
 * Calculate LTV:CAC ratio.
 * @param {number} avgMRR - average MRR per customer (cents)
 * @param {number} grossMargin - gross margin as decimal (0.85 = 85%)
 * @param {number} churnRate - monthly churn as decimal
 * @param {number} cac - customer acquisition cost (cents)
 * @returns {number|null} ratio, null if insufficient data
 */
export function calculateLTVCAC(avgMRR, grossMargin, churnRate, cac) {
	if (!avgMRR || !churnRate || !cac || churnRate === 0) return null;
	const ltv = (avgMRR * grossMargin) / churnRate;
	return ltv / cac;
}

/**
 * Estimate gross margin.
 * SaaS costs: Stripe fees (~2.9% + $0.30), Supabase, Cloudflare.
 * @param {number} revenueCents - total revenue (cents)
 * @param {number} stripeFeesCents - Stripe processing fees (cents)
 * @param {number} infraCostsCents - hosting + DB + other infra (cents)
 * @returns {number|null} margin as decimal, null if no revenue
 */
export function calculateGrossMargin(revenueCents, stripeFeesCents, infraCostsCents) {
	if (!revenueCents || revenueCents === 0) return null;
	return (revenueCents - stripeFeesCents - infraCostsCents) / revenueCents;
}

/**
 * Commercial-journey funnels (Premium V2 B4 — INSTRUMENTATION.md §2/§4).
 *
 * THE INVARIANT: Mise revenue (rev_) and client-payment volume (vol_)
 * are different measures and are NEVER summed, averaged, or displayed
 * as one number. The separation is structural: two functions, two
 * input families, two result objects, two admin panels. revFunnel
 * reads only users + the webhook ledger; volFunnel reads only
 * invoices + released-file rows. Neither accepts the other's inputs.
 *
 * Both return a dense per-day series (UTC days, zero-filled) for the
 * window ending at `now`, plus window totals of THEIR family only.
 */

/** @param {string} iso @returns {string} UTC day key YYYY-MM-DD */
function dayKey(iso) {
	return new Date(iso).toISOString().slice(0, 10);
}

/**
 * @param {number} days
 * @param {Date} now
 * @returns {string[]} ascending UTC day keys for the window
 */
function windowDays(days, now) {
	const out = [];
	const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	for (let i = days - 1; i >= 0; i--) {
		out.push(new Date(end - i * 86400000).toISOString().slice(0, 10));
	}
	return out;
}

/**
 * rev_ funnel — Mise's own commercial journey, derived from
 * webhook-written state (users rows + processed_stripe_events claims).
 * Counts only; the family's money figure is MRR (calculateMRR), which
 * this view deliberately does not restate or extend.
 *
 * @param {Array<{ created_at: string }>} users
 * @param {Array<{ type: string, created_at: string }>} ledgerEvents
 * @param {{ days?: number, now?: Date }} [opts]
 * @returns {{ days: Array<{ day: string, accountsCreated: number, checkoutsCompleted: number, checkoutsAbandoned: number, paymentsFailed: number, subscriptionsCancelled: number }>, totals: { accountsCreated: number, checkoutsCompleted: number, checkoutsAbandoned: number, paymentsFailed: number, subscriptionsCancelled: number } }}
 */
export function revFunnel(users, ledgerEvents, opts = {}) {
	const days = opts.days ?? 30;
	const now = opts.now ?? new Date();
	const keys = windowDays(days, now);
	const blank = () => ({ accountsCreated: 0, checkoutsCompleted: 0, checkoutsAbandoned: 0, paymentsFailed: 0, subscriptionsCancelled: 0 });
	const byDay = new Map(keys.map((k) => [k, { day: k, ...blank() }]));
	const bump = (/** @type {string} */ iso, /** @type {string} */ field) => {
		if (!iso) return;
		const row = byDay.get(dayKey(iso));
		if (row) row[/** @type {keyof ReturnType<typeof blank>} */ (field)] += 1;
	};
	for (const u of users ?? []) bump(u.created_at, 'accountsCreated');
	for (const e of ledgerEvents ?? []) {
		if (e.type === 'checkout.session.completed') bump(e.created_at, 'checkoutsCompleted');
		else if (e.type === 'checkout.session.expired') bump(e.created_at, 'checkoutsAbandoned');
		else if (e.type === 'invoice.payment_failed') bump(e.created_at, 'paymentsFailed');
		else if (e.type === 'customer.subscription.deleted') bump(e.created_at, 'subscriptionsCancelled');
	}
	const series = [...byDay.values()];
	const totals = blank();
	for (const row of series) {
		for (const k of /** @type {Array<keyof ReturnType<typeof blank>>} */ (Object.keys(totals))) totals[k] += row[k];
	}
	return { days: series, totals };
}

/**
 * vol_ funnel — client-payment volume through Connect, derived from
 * invoice rows + released-file rows. feeAccruedCents is the take-rate
 * fee accrued ON the volume (a property of the volume events); it is
 * not Mise revenue and is never added to any rev_ figure.
 *
 * @param {Array<{ sent_at?: string | null, paid_at?: string | null, amount_cents?: number | null, take_rate_bps?: number | null }>} invoices
 * @param {Array<{ released_at?: string | null }>} releasedFiles
 * @param {{ days?: number, now?: Date }} [opts]
 * @returns {{ days: Array<{ day: string, invoicesIssued: number, issuedCents: number, invoicesPaid: number, paidCents: number, feeAccruedCents: number, filesReleased: number }>, totals: { invoicesIssued: number, issuedCents: number, invoicesPaid: number, paidCents: number, feeAccruedCents: number, filesReleased: number } }}
 */
export function volFunnel(invoices, releasedFiles, opts = {}) {
	const days = opts.days ?? 30;
	const now = opts.now ?? new Date();
	const keys = windowDays(days, now);
	const blank = () => ({ invoicesIssued: 0, issuedCents: 0, invoicesPaid: 0, paidCents: 0, feeAccruedCents: 0, filesReleased: 0 });
	const byDay = new Map(keys.map((k) => [k, { day: k, ...blank() }]));
	for (const inv of invoices ?? []) {
		if (inv.sent_at) {
			const row = byDay.get(dayKey(inv.sent_at));
			if (row) {
				row.invoicesIssued += 1;
				row.issuedCents += inv.amount_cents ?? 0;
			}
		}
		if (inv.paid_at) {
			const row = byDay.get(dayKey(inv.paid_at));
			if (row) {
				row.invoicesPaid += 1;
				row.paidCents += inv.amount_cents ?? 0;
				row.feeAccruedCents += Math.round(((inv.amount_cents ?? 0) * (inv.take_rate_bps ?? 0)) / 10000);
			}
		}
	}
	for (const f of releasedFiles ?? []) {
		if (!f.released_at) continue;
		const row = byDay.get(dayKey(f.released_at));
		if (row) row.filesReleased += 1;
	}
	const series = [...byDay.values()];
	const totals = blank();
	for (const row of series) {
		for (const k of /** @type {Array<keyof ReturnType<typeof blank>>} */ (Object.keys(totals))) totals[k] += row[k];
	}
	return { days: series, totals };
}

/**
 * Format cents as dollars for display.
 * @param {number|null} cents
 * @returns {string}
 */
export function formatMoney(cents) {
	if (cents === null || cents === undefined) return '—';
	return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * Format a decimal as percentage.
 * @param {number|null} decimal
 * @returns {string}
 */
export function formatPercent(decimal) {
	if (decimal === null || decimal === undefined) return '—';
	return (decimal * 100).toFixed(1) + '%';
}
