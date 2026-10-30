// tests/w2-0-comp-mrr.test.mjs
//
// W2-0 (Ruling 1, 2026-10-29): the observatory counts NET-COLLECTED
// value only. A comped studio contributes $0.00 to MRR and its row
// renders the tier at list price with a "100% Comp" pill. The users
// table never carries coupons, so the collected basis derives from
// the Stripe subscription (stripePlans.collectedMonthlyCents), read
// fail-soft at load time by observatoryBilling.collectedByUserId.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { collectedMonthlyCents, strongestPercentOff } from '../src/lib/stripePlans.js';
import { calculateMRR } from '../src/lib/metrics.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const ENV = {
	STRIPE_PRICE_SOLO: 'price_solo',
	STRIPE_PRICE_STUDIO: 'price_studio',
	STRIPE_PRICE_WHITELABEL: 'price_wl',
	STRIPE_PRICE_SOLO_ANNUAL: 'price_solo_y',
	STRIPE_PRICE_STUDIO_ANNUAL: 'price_studio_y',
	STRIPE_PRICE_WHITELABEL_ANNUAL: 'price_wl_y'
};

/** @param {string} priceId @param {any} [extra] */
const sub = (priceId, extra = {}) => ({
	items: { data: [{ price: { id: priceId } }] },
	metadata: {},
	...extra
});

describe('collectedMonthlyCents — the collected basis', () => {
	it('no coupon: full list price in cents', () => {
		assert.equal(collectedMonthlyCents(sub('price_wl'), ENV), 9900);
		assert.equal(collectedMonthlyCents(sub('price_studio'), ENV), 4900);
	});
	it('100% off (either discount shape) collects 0', () => {
		assert.equal(collectedMonthlyCents(sub('price_wl', { discount: { coupon: { percent_off: 100 } } }), ENV), 0);
		assert.equal(collectedMonthlyCents(sub('price_wl', { discounts: [{ coupon: { percent_off: 100 } }] }), ENV), 0);
	});
	it('a partial percent-off collects proportionally', () => {
		assert.equal(collectedMonthlyCents(sub('price_studio', { discounts: [{ coupon: { percent_off: 50 } }] }), ENV), 2450);
	});
	it('an amount-off coupon reduces the take flat', () => {
		assert.equal(collectedMonthlyCents(sub('price_wl', { discount: { coupon: { amount_off: 2000 } } }), ENV), 7900);
	});
	it('annual prices monthlyize (yearly / 12)', () => {
		assert.equal(collectedMonthlyCents(sub('price_wl_y'), ENV), 8250);
		assert.equal(collectedMonthlyCents(sub('price_wl_y', { discount: { coupon: { percent_off: 100 } } }), ENV), 0);
	});
	it('metadata fallback resolves the plan as monthly (money rule)', () => {
		const s = sub('price_unknown', { metadata: { plan: 'studio' } });
		assert.equal(collectedMonthlyCents(s, ENV), 4900);
	});
	it('unresolvable returns null — the caller keeps the listed basis, never invents', () => {
		assert.equal(collectedMonthlyCents(sub('price_unknown'), ENV), null);
		assert.equal(collectedMonthlyCents(null, ENV), null);
	});
	it('strongestPercentOff reads the max across both shapes', () => {
		assert.equal(strongestPercentOff(sub('price_wl')), 0);
		assert.equal(
			strongestPercentOff(sub('price_wl', { discount: { coupon: { percent_off: 25 } }, discounts: [{ coupon: { percent_off: 40 } }] })),
			40
		);
	});
});

describe('calculateMRR overrides — metrics agrees with the observatory', () => {
	const users = [
		{ id: 'u-wl', plan: 'whitelabel', subscription_status: 'active' },
		{ id: 'u-st', plan: 'studio', subscription_status: 'active' },
		{ id: 'u-off', plan: 'solo', subscription_status: 'canceled' }
	];
	it('without overrides: listed-price basis, as before', () => {
		assert.equal(calculateMRR(users), 9900 + 4900);
	});
	it('a comped override contributes 0', () => {
		assert.equal(calculateMRR(users, new Map([['u-wl', 0]])), 4900);
	});
	it('a partial override contributes the collected figure', () => {
		assert.equal(calculateMRR(users, new Map([['u-st', 2450]])), 9900 + 2450);
	});
});

describe('surface wiring', () => {
	it('/admin derives totals from collected cents and marks comped rows', () => {
		const server = read('../src/routes/admin/+page.server.js');
		assert.match(server, /from '\$lib\/observatoryBilling\.js'/);
		assert.match(server, /mrrCents: activeRows\.reduce/);
		assert.match(server, /sum \+ r\.collectedCents/);
		assert.ok(!server.includes('sum + r.planPrice'));
		const page = read('../src/routes/admin/+page.svelte');
		assert.match(page, /\{r\.plan\} \(\$?\{r\.planPrice\}\) · 100% Comp/);
		assert.match(page, /fmt\(money\.totals\.mrrCents \?\? 0\)/);
		assert.match(page, /\/mo collected/);
	});
	it('/admin/metrics passes the Stripe-derived overrides into calculateMRR', () => {
		const server = read('../src/routes/admin/metrics/+page.server.js');
		assert.match(server, /collectedByUserId\(users \|\| \[\]\)/);
		assert.match(server, /calculateMRR\(users \|\| \[\], collectedOverrides\)/);
		assert.match(server, /stripe_customer_id/);
	});
});
