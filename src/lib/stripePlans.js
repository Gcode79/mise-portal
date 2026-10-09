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
import { PLAN_PRICE_ENV, PLAN_ANNUAL_PRICE_ENV } from './pricing.js';

/** @param {string} priceId @param {Record<string, string | undefined>} env @returns {string | null} */
export const planKeyFromPriceId = (priceId, env) =>
	Object.keys(PLAN_PRICE_ENV).find(
		/** @param {keyof typeof PLAN_PRICE_ENV} k @returns {boolean} */
		(k) => env[PLAN_PRICE_ENV[k]] === priceId
	) ?? null;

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
		const fromPrice = planKeyFromPriceId(item?.price?.id, env);
		if (fromPrice) return fromPrice;
	}
	return subscription.metadata?.plan ?? null;
}
