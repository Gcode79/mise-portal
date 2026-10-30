// src/lib/stripePlans.js
//
// Pure plan-resolution helpers for Stripe webhooks. No network, no secrets,
// no request context — safe to unit test.
//
// Money rule: the ACTIVE PRICE on the subscription is the source of truth.
// subscription.metadata.plan goes stale whenever the subscription changes
// outside the app (Dashboard edits, coupon applications). Trusting it first
// reverts out-of-band upgrades — on 2026-10-08 a Dashboard Solo->Studio
// upgrade was reverted to Solo by a coupon-triggered subscription.updated
// event because metadata.plan still said "solo".
import { PLANS, PLAN_PRICE_ENV, PLAN_ANNUAL_PRICE_ENV } from './pricing.js';

/** @param {string} priceId @param {Record<string, string | undefined>} env @returns {string | null} */
export const planKeyFromPriceId = (priceId, env) =>
	planAndIntervalFromPriceId(priceId, env).plan;

/**
 * Resolve plan key + billing interval from a Stripe price ID, checking the
 * monthly map first, then the annual map. Annual price IDs are created in
 * the Stripe Dashboard (Joshua owns it); until set, no annual price resolves
 * and annual attribution stays dormant — never misattributed.
 * @param {string | null | undefined} priceId
 * @param {Record<string, string | undefined>} env
 * @returns {{ plan: string | null, interval: 'month' | 'year' }}
 */
export const planAndIntervalFromPriceId = (priceId, env) => {
	if (!priceId) return { plan: null, interval: 'month' };
	for (const k of /** @type {(keyof typeof PLAN_PRICE_ENV)[]} */ (Object.keys(PLAN_PRICE_ENV))) {
		if (env[PLAN_PRICE_ENV[k]] === priceId) return { plan: k, interval: 'month' };
	}
	for (const k of /** @type {(keyof typeof PLAN_ANNUAL_PRICE_ENV)[]} */ (Object.keys(PLAN_ANNUAL_PRICE_ENV))) {
		if (env[PLAN_ANNUAL_PRICE_ENV[k]] === priceId) return { plan: k, interval: 'year' };
	}
	return { plan: null, interval: 'month' };
};

/**
 * Resolve the plan key for a subscription.updated event.
 * Priority: active price first, subscription.metadata.plan only as fallback
 * (for when the price doesn't resolve, e.g. env carries test price IDs
 * while the subscription is live).
 * @param {any} subscription Stripe subscription object
 * @param {Record<string, string | undefined>} env
 * @returns {string | null}
 */
export function resolveSubscriptionPlan(subscription, env) {
	for (const item of subscription.items?.data ?? []) {
		const fromPrice = planAndIntervalFromPriceId(item?.price?.id, env).plan;
		if (fromPrice) return fromPrice;
	}
	return subscription.metadata?.plan ?? null;
}

/**
 * Whether the subscription is fully comped: a 100%-off coupon is
 * attached, so invoices come to $0 while the plan's list price stays
 * the price of record. Both discount shapes are read — the legacy
 * singular `discount` and the current `discounts` array — because the
 * API has carried each in turn. Anything less than 100% off is a
 * discount, not a comp, and does not read as one.
 * @param {any} subscription Stripe subscription object
 * @returns {boolean}
 */
export function subscriptionComped(subscription) {
	return couponsOf(subscription).some((c) => c?.percent_off === 100);
}

/**
 * Every coupon on the subscription, across both discount shapes.
 * @param {any} subscription
 * @returns {any[]}
 */
function couponsOf(subscription) {
	const coupons = [];
	if (subscription?.discount?.coupon) coupons.push(subscription.discount.coupon);
	for (const d of subscription?.discounts ?? []) if (d?.coupon) coupons.push(d.coupon);
	return coupons;
}

/**
 * The strongest percent-off coupon on the subscription. 0 when the
 * subscription carries no percent-off coupon.
 * @param {any} subscription
 * @returns {number}
 */
export function strongestPercentOff(subscription) {
	let pct = 0;
	for (const c of couponsOf(subscription)) {
		if (typeof c?.percent_off === 'number') pct = Math.max(pct, c.percent_off);
	}
	return pct;
}

/**
 * What this subscription actually COLLECTS per month, in cents —
 * the observatory's basis (Ruling 1, 2026-10-29: MRR counts
 * net-collected value only; a comped studio is $0.00 of MRR, not
 * its tier's list price). Plan and interval resolve by the module's
 * money rule (active price first, metadata fallback as monthly);
 * annual prices monthlyize (yearly / 12). The strongest percent-off
 * coupon reduces the take proportionally; an amount-off coupon
 * reduces it flat. Returns null when the plan cannot be resolved —
 * the caller falls back to the listed-price basis rather than
 * inventing a number.
 * @param {any} subscription Stripe subscription object
 * @param {Record<string, string | undefined>} env
 * @returns {number | null}
 */
export function collectedMonthlyCents(subscription, env) {
	if (!subscription) return null;
	/** @type {string | null} */
	let plan = null;
	/** @type {'month' | 'year'} */
	let interval = 'month';
	for (const item of subscription.items?.data ?? []) {
		const r = planAndIntervalFromPriceId(item?.price?.id, env);
		if (r.plan) {
			plan = r.plan;
			interval = r.interval;
			break;
		}
	}
	if (!plan) plan = subscription.metadata?.plan ?? null;
	const def = plan ? PLANS[/** @type {keyof typeof PLANS} */ (plan)] : null;
	if (!def) return null;
	const base = interval === 'year' ? Math.round((def.yearly * 100) / 12) : def.price * 100;
	const pct = strongestPercentOff(subscription);
	if (pct > 0) return Math.max(0, Math.round(base * (1 - pct / 100)));
	let off = 0;
	for (const c of couponsOf(subscription)) {
		if (typeof c?.amount_off === 'number') off = Math.max(off, c.amount_off);
	}
	return Math.max(0, base - off);
}
