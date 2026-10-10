// tests/stripePlans.test.mjs
//
// Unit tests for src/lib/stripePlans.js — the plan-resolution logic behind
// the customer.subscription.updated webhook. Pure logic, no network.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
	planKeyFromPriceId,
	planAndIntervalFromPriceId,
	resolveSubscriptionPlan
} from '../src/lib/stripePlans.js';

const LIVE_ENV = {
	STRIPE_PRICE_SOLO: 'price_solo_live',
	STRIPE_PRICE_STUDIO: 'price_studio_live',
	STRIPE_PRICE_WHITELABEL: 'price_wl_live'
};

const subWith = ({ priceId, metadataPlan }) => ({
	items: { data: priceId ? [{ price: { id: priceId } }] : [] },
	metadata: metadataPlan ? { plan: metadataPlan } : {}
});

test('planKeyFromPriceId maps a known price id', () => {
	assert.equal(planKeyFromPriceId('price_studio_live', LIVE_ENV), 'studio');
	assert.equal(planKeyFromPriceId('price_nope', LIVE_ENV), null);
});

test('planAndIntervalFromPriceId resolves monthly vs annual', () => {
	const env = { ...LIVE_ENV, STRIPE_PRICE_STUDIO_ANNUAL: 'price_studio_annual' };
	assert.deepEqual(planAndIntervalFromPriceId('price_studio_live', env), {
		plan: 'studio',
		interval: 'month'
	});
	assert.deepEqual(planAndIntervalFromPriceId('price_studio_annual', env), {
		plan: 'studio',
		interval: 'year'
	});
	assert.deepEqual(planAndIntervalFromPriceId('price_nope', env), {
		plan: null,
		interval: 'month'
	});
});

test('REGRESSION 2026-10-08: stale metadata.plan must not override the live price', () => {
	// The real incident: subscription upgraded Solo->Studio in the Dashboard
	// (metadata.plan still "solo"), then a coupon application fired
	// subscription.updated and the handler wrote "solo" back to the DB.
	const sub = subWith({ priceId: 'price_studio_live', metadataPlan: 'solo' });
	assert.equal(resolveSubscriptionPlan(sub, LIVE_ENV), 'studio');
});

test('metadata.plan is the fallback when the price does not resolve', () => {
	// e.g. production env carries test price IDs while the subscription is live.
	const sub = subWith({ priceId: 'price_unknown_live', metadataPlan: 'studio' });
	assert.equal(resolveSubscriptionPlan(sub, LIVE_ENV), 'studio');
});

test('no price and no metadata resolves to null (caller leaves plan untouched)', () => {
	const sub = subWith({ priceId: null, metadataPlan: null });
	assert.equal(resolveSubscriptionPlan(sub, LIVE_ENV), null);
});

test('first resolving item wins on multi-item subscriptions', () => {
	const sub = {
		items: { data: [{ price: { id: 'price_nope' } }, { price: { id: 'price_solo_live' } }] },
		metadata: {}
	};
	assert.equal(resolveSubscriptionPlan(sub, LIVE_ENV), 'solo');
});

test('annual active price overrides stale metadata, just like monthly pricing', () => {
 const env = { ...LIVE_ENV, STRIPE_PRICE_STUDIO_ANNUAL: 'price_studio_annual' };
 assert.equal(resolveSubscriptionPlan(subWith({priceId:'price_studio_annual',metadataPlan:'solo'}), env), 'studio');
 assert.equal(resolveSubscriptionPlan(subWith({priceId:'price_studio_annual'}), env), 'studio');
});
