// Plan-change decision logic. Pure — no I/O, no Stripe, no database.
// The settings ?/changePlan action calls these, then executes the returned
// Stripe update. Tested in tests/plan-change.test.mjs.
import { PLANS, PLAN_ORDER, PLAN_PRICE_ENV } from './pricing.js';

/**
 * Validate a plan-change request.
 * @param {{ currentPlan?: string | null, requestedPlan?: string | null, env?: Record<string, string | undefined> }}
 * @returns {{ ok: true, planKey: string, priceId: string, direction: 'upgrade' | 'downgrade', delta: number } | { ok: false, error: string }}
 */
export function validatePlanChange({ currentPlan = null, requestedPlan = null, env = {} }) {
	const planKey = (requestedPlan ?? '').toString().trim();
	if (!PLANS[planKey]) {
		return { ok: false, error: 'Choose a valid plan.' };
	}
	if (planKey === currentPlan) {
		return { ok: false, error: `You're already on the ${PLANS[planKey].name} plan.` };
	}
	const priceId = env[PLAN_PRICE_ENV[planKey]];
	if (!priceId) {
		return { ok: false, error: 'Billing is not configured for this plan yet.' };
	}
	// PLAN_ORDER is cheapest-first. An unknown current plan (e.g. 'none')
	// sits below every paid tier, so any move to a paid plan is an upgrade.
	const fromIdx = PLAN_ORDER.indexOf(currentPlan);
	const toIdx = PLAN_ORDER.indexOf(planKey);
	const direction = toIdx > fromIdx ? 'upgrade' : 'downgrade';
	const delta = PLANS[planKey].price - (PLANS[currentPlan]?.price ?? 0);
	return { ok: true, planKey, priceId, direction, delta };
}

/**
 * Build the stripe.subscriptions.update() params for a validated change.
 * @param {{ subscription?: any, priceId?: string, planKey?: string }}
 * @returns {{ ok: true, params: object } | { ok: false, error: string }}
 */
export function buildPlanUpdateParams({ subscription = null, priceId = null, planKey = null }) {
	if (!subscription?.id) {
		return { ok: false, error: 'No active subscription found. Start a subscription first.' };
	}
	if (subscription.status !== 'active' && subscription.status !== 'trialing') {
		return {
			ok: false,
			error: `Your subscription is ${subscription.status} — resolve that in Manage billing first.`
		};
	}
	if (subscription.cancel_at_period_end) {
		return {
			ok: false,
			error: 'Your subscription is set to cancel at period end. Reactivate it in Manage billing before changing plans.'
		};
	}
	const item = subscription.items?.data?.[0];
	if (!item?.id) {
		return { ok: false, error: 'Your subscription has no billable item — contact support.' };
	}
	if (item.price?.id === priceId) {
		return { ok: false, error: "You're already on that plan's billing." };
	}
	return {
		ok: true,
		params: {
			items: [{ id: item.id, price: priceId }],
			proration_behavior: 'create_prorations',
			// The customer.subscription.updated webhook reads metadata.plan
			// first, so the plan syncs deterministically from this write.
			metadata: { ...(subscription.metadata ?? {}), plan: planKey }
		}
	};
}

/**
 * User-facing confirmation line for a completed change.
 */
export function planChangeMessage(planKey, direction) {
	const name = PLANS[planKey]?.name ?? planKey;
	return direction === 'upgrade'
		? `You're now on the ${name} plan. The prorated difference was charged today.`
		: `You're now on the ${name} plan. A prorated credit will apply to your next invoice.`;
}
