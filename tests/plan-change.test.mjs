// tests/plan-change.test.mjs
//
// Plan-change decision logic. Pure — no database, no network, no SvelteKit.
// Run with: npm test  (node --test tests/)
//
// Covers validatePlanChange (plan key validation, same-plan rejection,
// missing price env, upgrade/downgrade direction + delta math) and
// buildPlanUpdateParams (Stripe update shape, metadata merge, and every
// rejection: no subscription, bad status, cancel-at-period-end, missing
// item, already-on-price).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	validatePlanChange,
	buildPlanUpdateParams,
	planChangeMessage
} from '../src/lib/planChange.js';

const ENV = {
	STRIPE_PRICE_SOLO: 'price_solo',
	STRIPE_PRICE_STUDIO: 'price_studio',
	STRIPE_PRICE_WHITELABEL: 'price_wl'
};

const liveSub = (overrides = {}) => ({
	id: 'sub_123',
	status: 'active',
	cancel_at_period_end: false,
	metadata: { email: 'owner@studio.com', plan: 'solo' },
	items: { data: [{ id: 'si_123', price: { id: 'price_solo' } }] },
	...overrides
});

describe('validatePlanChange', () => {
	it('rejects an unknown plan key', () => {
		const r = validatePlanChange({ currentPlan: 'solo', requestedPlan: 'mega', env: ENV });
		assert.equal(r.ok, false);
		assert.match(r.error, /valid plan/);
	});

	it('rejects a missing plan key', () => {
		const r = validatePlanChange({ currentPlan: 'solo', requestedPlan: '', env: ENV });
		assert.equal(r.ok, false);
	});

	it('rejects changing to the current plan, naming it', () => {
		const r = validatePlanChange({ currentPlan: 'studio', requestedPlan: 'studio', env: ENV });
		assert.equal(r.ok, false);
		assert.match(r.error, /Studio/);
	});

	it('rejects when the target plan has no price env var', () => {
		const r = validatePlanChange({ currentPlan: 'solo', requestedPlan: 'studio', env: {} });
		assert.equal(r.ok, false);
		assert.match(r.error, /not configured/);
	});

	it('detects upgrades with the monthly delta', () => {
		const r = validatePlanChange({ currentPlan: 'solo', requestedPlan: 'studio', env: ENV });
		assert.equal(r.ok, true);
		assert.equal(r.direction, 'upgrade');
		assert.equal(r.delta, 20);
		assert.equal(r.priceId, 'price_studio');
		assert.equal(r.planKey, 'studio');
	});

	it('detects downgrades with a negative delta', () => {
		const r = validatePlanChange({ currentPlan: 'whitelabel', requestedPlan: 'solo', env: ENV });
		assert.equal(r.ok, true);
		assert.equal(r.direction, 'downgrade');
		assert.equal(r.delta, -70);
	});

	it('treats an unknown current plan as below every paid tier', () => {
		const r = validatePlanChange({ currentPlan: 'none', requestedPlan: 'solo', env: ENV });
		assert.equal(r.ok, true);
		assert.equal(r.direction, 'upgrade');
	});
});

describe('buildPlanUpdateParams', () => {
	it('builds the Stripe update with proration and merged metadata', () => {
		const r = buildPlanUpdateParams({
			subscription: liveSub(),
			priceId: 'price_studio',
			planKey: 'studio'
		});
		assert.equal(r.ok, true);
		assert.deepEqual(r.params.items, [{ id: 'si_123', price: 'price_studio' }]);
		assert.equal(r.params.proration_behavior, 'create_prorations');
		// Existing metadata (email) survives; plan is overwritten.
		assert.deepEqual(r.params.metadata, { email: 'owner@studio.com', plan: 'studio' });
	});

	it('rejects a missing subscription', () => {
		const r = buildPlanUpdateParams({ subscription: null, priceId: 'price_studio', planKey: 'studio' });
		assert.equal(r.ok, false);
	});

	it('rejects non-active, non-trialing statuses', () => {
		for (const status of ['past_due', 'canceled', 'incomplete']) {
			const r = buildPlanUpdateParams({
				subscription: liveSub({ status }),
				priceId: 'price_studio',
				planKey: 'studio'
			});
			assert.equal(r.ok, false, status);
			assert.match(r.error, new RegExp(status));
		}
	});

	it('allows trialing subscriptions', () => {
		const r = buildPlanUpdateParams({
			subscription: liveSub({ status: 'trialing' }),
			priceId: 'price_studio',
			planKey: 'studio'
		});
		assert.equal(r.ok, true);
	});

	it('rejects a subscription set to cancel at period end', () => {
		const r = buildPlanUpdateParams({
			subscription: liveSub({ cancel_at_period_end: true }),
			priceId: 'price_studio',
			planKey: 'studio'
		});
		assert.equal(r.ok, false);
		assert.match(r.error, /cancel/);
	});

	it('rejects a subscription with no billable item', () => {
		const r = buildPlanUpdateParams({
			subscription: liveSub({ items: { data: [] } }),
			priceId: 'price_studio',
			planKey: 'studio'
		});
		assert.equal(r.ok, false);
	});

	it('rejects when the item is already on the target price', () => {
		const r = buildPlanUpdateParams({
			subscription: liveSub(),
			priceId: 'price_solo',
			planKey: 'solo'
		});
		assert.equal(r.ok, false);
	});
});

describe('planChangeMessage', () => {
	it('tells upgraders they were charged the difference today', () => {
		assert.match(planChangeMessage('studio', 'upgrade'), /Studio/);
		assert.match(planChangeMessage('studio', 'upgrade'), /prorated difference was charged today/);
	});

	it('tells downgraders a credit applies to the next invoice', () => {
		assert.match(planChangeMessage('solo', 'downgrade'), /Solo/);
		assert.match(planChangeMessage('solo', 'downgrade'), /prorated credit.*next invoice/);
	});
});
