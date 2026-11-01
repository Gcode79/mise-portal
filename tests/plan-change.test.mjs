// tests/plan-change.test.mjs
//
// Plan-change decision logic. Pure — no database, no network, no SvelteKit.
// Run with: npm test  (node --test tests/)
//
// Covers validatePlanChange (plan key validation, same-plan rejection,
// missing price env, upgrade/downgrade direction + delta math),
// assertSubscriptionChangeable (the shared guards), buildImmediateUpdateParams
// (upgrade charge-today params + failed-payment hardening + idempotency),
// buildDowngradeScheduleParams (period-end schedule shape),
// downgradeMetadata (pending-plan markers), pendingScheduleId, subscriptionPeriodEnd
// (item-level period end for the current Stripe API shape, top-level fallback),
// formatCents, and planChangeMessage (upgrade/downgrade copy).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	validatePlanChange,
	assertSubscriptionChangeable,
	pendingScheduleId,
	subscriptionPeriodEnd,
	buildImmediateUpdateParams,
	buildDowngradeScheduleParams,
	downgradeMetadata,
	formatCents,
	planChangeMessage,
	formatBillingDate,
	PRORATION_EXPLAINER
} from '../src/lib/planChange.js';

const ENV = {
	STRIPE_PRICE_SOLO: 'price_solo',
	STRIPE_PRICE_STUDIO: 'price_studio',
	STRIPE_PRICE_WHITELABEL: 'price_wl'
};

// An active subscription's period end is always in the future, so the
// fixture anchors to the real clock — a hard-coded date (the old
// fixture's 2026-11-01) silently stops meaning "active subscription"
// the day it passes. The tripwire test in the subscriptionPeriodEnd
// block fails loudly if a future edit re-hardcodes a stale date.
const PERIOD_END = Math.floor(Date.now() / 1000) + 30 * 86400;

const liveSub = (overrides = {}) => ({
	id: 'sub_123',
	status: 'active',
	cancel_at_period_end: false,
	metadata: { email: 'owner@studio.com', plan: 'solo' },
	// Current Stripe API shape: current_period_end lives on the
	// subscription ITEM, not top-level on the subscription (the top-level
	// fields were removed). subscriptionPeriodEnd() handles both.
	items: { data: [{ id: 'si_123', price: { id: 'price_solo' }, current_period_end: PERIOD_END }] },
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

describe('assertSubscriptionChangeable', () => {
	it('accepts an active subscription and returns the item', () => {
		const r = assertSubscriptionChangeable({ subscription: liveSub(), priceId: 'price_studio' });
		assert.equal(r.ok, true);
		assert.equal(r.item.id, 'si_123');
		assert.equal(r.currentPriceId, 'price_solo');
	});

	it('accepts trialing subscriptions', () => {
		const r = assertSubscriptionChangeable({ subscription: liveSub({ status: 'trialing' }), priceId: 'price_studio' });
		assert.equal(r.ok, true);
	});

	it('rejects a missing subscription', () => {
		const r = assertSubscriptionChangeable({ subscription: null, priceId: 'price_studio' });
		assert.equal(r.ok, false);
	});

	it('rejects non-active, non-trialing statuses, naming them', () => {
		for (const status of ['past_due', 'canceled', 'incomplete']) {
			const r = assertSubscriptionChangeable({
				subscription: liveSub({ status }),
				priceId: 'price_studio'
			});
			assert.equal(r.ok, false, status);
			assert.match(r.error, new RegExp(status));
		}
	});

	it('rejects a subscription set to cancel at period end', () => {
		const r = assertSubscriptionChangeable({
			subscription: liveSub({ cancel_at_period_end: true }),
			priceId: 'price_studio'
		});
		assert.equal(r.ok, false);
		assert.match(r.error, /cancel/);
	});

	it('rejects a subscription with no billable item', () => {
		const r = assertSubscriptionChangeable({
			subscription: liveSub({ items: { data: [] } }),
			priceId: 'price_studio'
		});
		assert.equal(r.ok, false);
	});

	it('rejects when the item is already on the target price', () => {
		const r = assertSubscriptionChangeable({ subscription: liveSub(), priceId: 'price_solo' });
		assert.equal(r.ok, false);
	});
});

describe('buildImmediateUpdateParams', () => {
	it('charges active upgrades today and hardens against failed payment', () => {
		const sub = liveSub();
		const { params, idempotencyKey } = buildImmediateUpdateParams({
			subscription: sub,
			item: sub.items.data[0],
			priceId: 'price_studio',
			planKey: 'studio',
			direction: 'upgrade'
		});
		assert.deepEqual(params.items, [{ id: 'si_123', price: 'price_studio' }]);
		assert.equal(params.proration_behavior, 'always_invoice');
		assert.equal(params.payment_behavior, 'error_if_incomplete');
		// Existing metadata survives; plan flips; pending markers clear.
		assert.deepEqual(params.metadata, {
			email: 'owner@studio.com',
			plan: 'studio',
			pending_plan: '',
			pending_schedule: ''
		});
		assert.equal(idempotencyKey, 'plan-change-sub_123-price_studio');
	});

	it('uses create_prorations for trialing subscriptions (no charge yet)', () => {
		const sub = liveSub({ status: 'trialing' });
		const { params } = buildImmediateUpdateParams({
			subscription: sub,
			item: sub.items.data[0],
			priceId: 'price_studio',
			planKey: 'studio',
			direction: 'upgrade'
		});
		assert.equal(params.proration_behavior, 'create_prorations');
		assert.equal(params.payment_behavior, undefined);
	});

	it('does not add payment hardening to non-upgrade immediate paths', () => {
		const sub = liveSub();
		const { params } = buildImmediateUpdateParams({
			subscription: sub,
			item: sub.items.data[0],
			priceId: 'price_studio',
			planKey: 'studio',
			direction: 'downgrade'
		});
		assert.equal(params.proration_behavior, 'always_invoice');
		assert.equal(params.payment_behavior, undefined);
	});
});

describe('buildDowngradeScheduleParams', () => {
	it('schedules the current price to period end, then the cheaper price', () => {
		const r = buildDowngradeScheduleParams({
			customerId: 'cus_123',
			currentPriceId: 'price_studio',
			priceId: 'price_solo',
			planKey: 'solo',
			periodEnd: PERIOD_END
		});
		assert.equal(r.ok, true);
		const p = r.scheduleParams;
		assert.equal(p.customer, 'cus_123');
		assert.equal(p.start_date, 'now');
		assert.equal(p.end_behavior, 'release');
		assert.equal(p.metadata.target_plan, 'solo');
		assert.equal(p.phases.length, 2);
		assert.deepEqual(p.phases[0].items, [{ price: 'price_studio' }]);
		assert.equal(p.phases[0].end_date, PERIOD_END);
		assert.equal(p.phases[0].proration_behavior, 'none');
		assert.deepEqual(p.phases[1].items, [{ price: 'price_solo' }]);
	});

	it('rejects a missing customer', () => {
		const r = buildDowngradeScheduleParams({
			customerId: null,
			currentPriceId: 'price_studio',
			priceId: 'price_solo',
			planKey: 'solo',
			periodEnd: PERIOD_END
		});
		assert.equal(r.ok, false);
	});

	it('rejects an unreadable current price', () => {
		const r = buildDowngradeScheduleParams({
			customerId: 'cus_123',
			currentPriceId: null,
			priceId: 'price_solo',
			planKey: 'solo',
			periodEnd: PERIOD_END
		});
		assert.equal(r.ok, false);
	});

	it('rejects an unreadable period end', () => {
		const r = buildDowngradeScheduleParams({
			customerId: 'cus_123',
			currentPriceId: 'price_studio',
			priceId: 'price_solo',
			planKey: 'solo',
			periodEnd: null
		});
		assert.equal(r.ok, false);
	});
});

describe('downgradeMetadata / pendingScheduleId', () => {
	it('keeps plan on the current plan and marks the pending one', () => {
		const sub = liveSub();
		const meta = downgradeMetadata({
			subscription: sub,
			planKey: 'solo',
			currentPlanKey: 'studio',
			scheduleId: 'sub_sched_1'
		});
		assert.equal(meta.plan, 'studio');
		assert.equal(meta.pending_plan, 'solo');
		assert.equal(meta.pending_schedule, 'sub_sched_1');
		assert.equal(meta.email, 'owner@studio.com');
	});

	it('reads a pending schedule id, or null when absent', () => {
		assert.equal(pendingScheduleId(liveSub()), null);
		assert.equal(
			pendingScheduleId(liveSub({ metadata: { pending_schedule: 'sub_sched_1' } })),
			'sub_sched_1'
		);
	});
});

describe('subscriptionPeriodEnd', () => {
	it('reads the item-level period end (current Stripe API shape)', () => {
		assert.equal(subscriptionPeriodEnd(liveSub()), PERIOD_END);
	});

	it('the fixture period end is in the future (the fixture means an active subscription)', () => {
		assert.ok(
			subscriptionPeriodEnd(liveSub()) > Math.floor(Date.now() / 1000),
			'fixture current_period_end must be future-dated — anchor it relative to now, never a hard-coded date'
		);
	});

	it('prefers the item-level value when both shapes are present', () => {
		assert.equal(subscriptionPeriodEnd(liveSub({ current_period_end: 111 })), PERIOD_END);
	});

	it('falls back to the top-level field (older API shape)', () => {
		const sub = liveSub({
			items: { data: [{ id: 'si_123', price: { id: 'price_solo' } }] },
			current_period_end: PERIOD_END
		});
		assert.equal(subscriptionPeriodEnd(sub), PERIOD_END);
	});

	it('returns null when the period end is unreadable', () => {
		assert.equal(subscriptionPeriodEnd(liveSub({ items: { data: [] } })), null);
		assert.equal(subscriptionPeriodEnd(liveSub({ items: null })), null);
		assert.equal(subscriptionPeriodEnd(null), null);
	});
});

describe('formatCents', () => {
	it('formats integer cents as USD', () => {
		assert.equal(formatCents(1240), '$12.40');
		assert.equal(formatCents(0), '$0.00');
		assert.equal(formatCents(null), '$0.00');
	});
});

describe('planChangeMessage', () => {
	it('tells upgraders the prorated difference was charged today', () => {
		assert.match(planChangeMessage('studio', 'upgrade'), /Studio/);
		assert.match(planChangeMessage('studio', 'upgrade'), /prorated difference was charged today/);
	});

	it('names the exact amount when the preview amount is known', () => {
		assert.match(planChangeMessage('studio', 'upgrade', { amountCents: 1240 }), /\$12\.40 was charged today/);
	});

	it('tells trialing upgraders nothing is charged until the trial ends', () => {
		assert.match(planChangeMessage('studio', 'upgrade', { trialing: true }), /trial ends/);
	});

	it('tells downgraders the current plan stays active until the start date', () => {
		const msg = planChangeMessage('solo', 'downgrade', {
			startsOn: 'October 30, 2026',
			currentName: 'Studio'
		});
		assert.match(msg, /Solo/);
		assert.match(msg, /October 30, 2026/);
		assert.match(msg, /Studio plan stays active until then/);
	});

	it('exports the plain-language proration explainer', () => {
		assert.match(PRORATION_EXPLAINER, /remaining days/i);
	});
});

describe('formatBillingDate', () => {
	// 2026-10-30T05:00:00Z reads as Oct 29 in Honolulu (UTC-10) and Oct 30
	// in UTC. The membership card (browser tz), the downgrade preview
	// (worker tz), and the confirm message must all agree — the 2026-10-01
	// test-mode downgrade showed Oct 29 / Oct 30 / Oct 31 across surfaces.
	it('pins to UTC so every surface agrees on the same instant', () => {
		const epoch = Date.parse('2026-10-30T05:00:00Z') / 1000;
		assert.equal(formatBillingDate(epoch), 'October 30, 2026');
	});

	// W3-2 walk Finding 2 (2026-10-31): the Billing PANEL's dates are
	// the exception to the UTC pin — the studio reads its renewal
	// against the Stripe portal, which renders the studio's local
	// day. The panel passes its timezone explicitly; every other
	// caller keeps the UTC default above.
	it('renders in an explicit timezone when one is passed (Billing panel)', () => {
		const epoch = Date.parse('2026-11-09T01:18:00Z') / 1000;
		assert.equal(formatBillingDate(epoch, 'Pacific/Honolulu'), 'November 8, 2026');
		assert.equal(formatBillingDate(epoch, 'UTC'), 'November 9, 2026');
	});

	it('falls back to UTC for an unrecognized timezone instead of throwing', () => {
		const epoch = Date.parse('2026-11-09T01:18:00Z') / 1000;
		assert.equal(formatBillingDate(epoch, 'Not/AZone'), 'November 9, 2026');
	});

	it('returns null for missing or unreadable input', () => {
		assert.equal(formatBillingDate(null), null);
		assert.equal(formatBillingDate(undefined), null);
		assert.equal(formatBillingDate(NaN), null);
	});
});
