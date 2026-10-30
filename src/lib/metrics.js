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
