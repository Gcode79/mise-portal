// src/lib/observatoryBilling.js
//
// Server-only: what each studio's subscription actually COLLECTS per
// month, read from Stripe at load time (Ruling 1, 2026-10-29: the
// observatory counts net-collected value only — a comped studio is
// $0.00 of MRR, not its tier's list price). The users table cannot
// answer this: it carries plan + status, never the coupons. Stripe
// is the source of truth, the same derivation the Membership card
// uses (settings load).
//
// Fail-soft by design: a studio whose lookup fails, or who has no
// Stripe customer, is simply ABSENT from the returned map and the
// caller falls back to the listed-price basis it used before — an
// observatory that errors out on a Stripe hiccup serves no one.

import { errorText } from './log.js';
import { getStripe } from '$lib/stripeMode.js';
import { serverEnv } from '$lib/serverEnv.js';
import { collectedMonthlyCents, subscriptionComped } from '$lib/stripePlans.js';

/**
 * @param {Array<{ id: string, subscription_status?: string | null, stripe_customer_id?: string | null }>} users
 * @returns {Promise<Map<string, { collectedCents: number, comped: boolean }>>}
 */
export async function collectedByUserId(users) {
	/** @type {Map<string, { collectedCents: number, comped: boolean }>} */
	const out = new Map();
	const { env } = serverEnv();
	if (!env.STRIPE_SECRET_KEY) return out;
	const stripe = getStripe();
	for (const u of users ?? []) {
		if (u.subscription_status !== 'active' || !u.stripe_customer_id) continue;
		try {
			const subs = await stripe.subscriptions.list({ customer: u.stripe_customer_id, limit: 10 });
			const sub = (subs?.data ?? []).find(
				/** @param {any} s */ (s) => s.status === 'active' || s.status === 'trialing'
			);
			if (!sub) continue;
			const cents = collectedMonthlyCents(sub, env);
			if (cents === null) continue;
			out.set(u.id, { collectedCents: cents, comped: subscriptionComped(sub) });
		} catch (err) {
			console.error('observatory billing lookup failed for user', u.id, errorText(err));
		}
	}
	return out;
}
