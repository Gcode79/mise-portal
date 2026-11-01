// tests/membership-binding.test.mjs
//
// W1-3 (Membership exhibit): the /settings Membership card must bind to
// the LIVE Stripe subscription — the shared resolver's rule (active
// price is the source of truth), never this page's own lookup. The
// defect: the page re-implemented planKeyFromPriceId inline, called it
// WITHOUT env (so the price path could never match), and consulted
// subscription.metadata.plan FIRST — a stale local users.plan row won,
// and a White-Label subscription rendered as "Studio — $49/month".

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { resolveSubscriptionPlan, subscriptionComped } from '../src/lib/stripePlans.js';

const ENV = {
	STRIPE_PRICE_SOLO: 'price_solo',
	STRIPE_PRICE_STUDIO: 'price_studio',
	STRIPE_PRICE_WHITELABEL: 'price_wl'
};
const sub = (priceId, metadata = {}) => ({
	items: { data: [{ price: { id: priceId } }] },
	metadata
});

describe('the binding the Membership card now uses', () => {
	it('the active price wins over stale metadata (the exhibit case)', () => {
		assert.equal(resolveSubscriptionPlan(sub('price_wl', { plan: 'studio' }), ENV), 'whitelabel');
	});
	it('the active price wins over a stale local-row-shaped metadata', () => {
		assert.equal(resolveSubscriptionPlan(sub('price_wl', {}), ENV), 'whitelabel');
	});
	it('metadata is the fallback when the price does not resolve', () => {
		assert.equal(resolveSubscriptionPlan(sub('price_unknown', { plan: 'studio' }), ENV), 'studio');
		assert.equal(resolveSubscriptionPlan(sub('price_unknown', {}), ENV), null);
	});
});

describe('subscriptionComped', () => {
	it('legacy singular discount at 100% off is a comp', () => {
		assert.equal(subscriptionComped({ discount: { coupon: { percent_off: 100 } } }), true);
	});
	it('current discounts array at 100% off is a comp', () => {
		assert.equal(subscriptionComped({ discounts: [{ coupon: { percent_off: 100 } }] }), true);
	});
	it('a partial discount is not a comp', () => {
		assert.equal(subscriptionComped({ discount: { coupon: { percent_off: 50 } } }), false);
		assert.equal(subscriptionComped({ discounts: [{ coupon: { percent_off: 20 } }] }), false);
	});
	it('no discount, no subscription — not comped', () => {
		assert.equal(subscriptionComped({}), false);
		assert.equal(subscriptionComped(null), false);
		assert.equal(subscriptionComped(undefined), false);
	});
});

describe('settings page wiring (source pins)', () => {
	const server = readFileSync(new URL('../src/routes/settings/+page.server.js', import.meta.url), 'utf8');
	const page = readFileSync(new URL('../src/routes/settings/+page.svelte', import.meta.url), 'utf8');

	it('resolves the plan through the shared stripePlans resolver, env included', () => {
		assert.match(server, /import \{ resolveSubscriptionPlan, subscriptionComped \} from '\$lib\/stripePlans\.js'/);
		assert.match(server, /resolveSubscriptionPlan\(subscription, env\) \?\? currentPlan/);
	});
	it('the dead inline re-implementation is gone', () => {
		assert.ok(!server.includes('const planKeyFromPriceId'), 'no local planKeyFromPriceId remains');
		assert.ok(!/subscription\.metadata\?\.plan \?\?\s*\n?\s*planKeyFromPriceId/.test(server), 'metadata-first precedence is gone');
	});
	it('binds to the live subscription, not the newest record', () => {
		assert.match(server, /s\.status === 'active' \|\| s\.status === 'trialing'/);
	});
	it('membership carries the comp flag and the card renders it', () => {
		assert.match(server, /comped: subscriptionComped\(subscription\)/);
		assert.match(page, /\{#if m\.comped\}/);
		assert.match(page, /Comped — \$0 due on this plan/);
	});
	it('the renewal date renders in the studio local timezone for the Billing panel (W3-2 walk Finding 2, 2026-10-31 — this pin deliberately amends the earlier UTC-only pin; the formatter default stays UTC everywhere else)', () => {
		assert.match(page, /formatBillingDate\(Date\.parse\(m\.billingPeriodEnd\) \/ 1000, m\.billingTimeZone \?\? 'UTC'\)/);
	});
});
