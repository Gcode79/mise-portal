// Plan-change decision logic. Pure — no I/O, no Stripe, no database.
// The settings previewPlanChange / changePlan actions call these, then
// execute the returned Stripe calls. Tested in tests/plan-change.test.mjs.
//
// Behavior follows the premium reference study (Stripe customer portal,
// Linear, Mercury — 2026-09-30):
// - Upgrades apply immediately and charge the prorated difference TODAY
//   (always_invoice), with payment_behavior='error_if_incomplete' so a
//   declined card keeps the user on the old plan instead of flipping the
//   plan on a failed invoice.
// - Downgrades take effect at the NEXT BILLING DATE via a subscription
//   schedule (end_behavior 'release'): the user keeps the current plan
//   until then, with no immediate charge or credit.
// - Trialing subscriptions always use the immediate path (no money has
//   moved yet, so there is nothing to prorate or schedule).
import { PLANS, PLAN_ORDER, PLAN_PRICE_ENV } from './pricing.js';

/** Plain-language proration explainer shown before confirmation. */
export const PRORATION_EXPLAINER =
	'Plan changes prorate the remaining days in your billing period.';

/**
 * Validate a plan-change request.
 * @param {object} args
 * @param {string | null} [args.currentPlan]
 * @param {string | null} [args.requestedPlan]
 * @param {Record<string, string | undefined>} [args.env]
 * @returns {object}
 */
export function validatePlanChange({ currentPlan = null, requestedPlan = null, env = {} }) {
	const planKey = (requestedPlan ?? '').toString().trim();
	if (!PLANS[/** @type {keyof typeof PLANS} */ (planKey)]) {
		return { ok: false, error: 'Choose a valid plan.' };
	}
	if (planKey === currentPlan) {
		return { ok: false, error: `You're already on the ${PLANS[/** @type {keyof typeof PLANS} */ (planKey)].name} plan.` };
	}
	const priceId = env[PLAN_PRICE_ENV[/** @type {keyof typeof PLAN_PRICE_ENV} */ (planKey)]];
	if (!priceId) {
		return { ok: false, error: 'Billing is not configured for this plan yet.' };
	}
	// PLAN_ORDER is cheapest-first. An unknown current plan (e.g. 'none')
	// sits below every paid tier, so any move to a paid plan is an upgrade.
	const fromIdx = PLAN_ORDER.indexOf(/** @type {string} */ (currentPlan ?? 'none'));
	const toIdx = PLAN_ORDER.indexOf(planKey);
	const direction = toIdx > fromIdx ? 'upgrade' : 'downgrade';
	const currentPrice = currentPlan ? PLANS[/** @type {keyof typeof PLANS} */ (currentPlan)]?.price ?? 0 : 0;
	const delta = PLANS[/** @type {keyof typeof PLANS} */ (planKey)].price - currentPrice;
	return { ok: true, planKey, priceId, direction, delta };
}

/**
 * Shared guards for any plan change against a live Stripe subscription.
 * @param {object} args
 * @param {any} [args.subscription]
 * @param {string | null} [args.priceId]
 * @returns {object}
 */
export function assertSubscriptionChangeable({ subscription = null, priceId = null }) {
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
	return { ok: true, item, currentPriceId: item.price?.id ?? null };
}

/**
 * Read the billing period end off a Stripe subscription.
 *
 * Current Stripe API versions return current_period_end on the
 * subscription ITEM, not on the subscription itself (the top-level
 * fields were removed from the Subscription object). Older API versions
 * return it top-level. Item-level first, top-level as fallback.
 *
 * @param {any} subscription
 * @returns {number | null} epoch seconds, or null when unreadable
 */
export function subscriptionPeriodEnd(subscription) {
	const itemEnd = subscription?.items?.data?.[0]?.current_period_end;
	if (itemEnd != null && !Number.isNaN(Number(itemEnd))) return Number(itemEnd);
	const topEnd = subscription?.current_period_end;
	if (topEnd != null && !Number.isNaN(Number(topEnd))) return Number(topEnd);
	return null;
}

/**
 * Format a Stripe epoch-seconds timestamp as a billing date ("October 30,
 * 2026"). The DEFAULT is pinned to UTC: Stripe timestamps are UTC
 * instants, and every surface (membership card, downgrade preview,
 * confirm message) must show the SAME date for the same instant. An
 * unpinned toLocaleDateString renders in the ambient timezone — the
 * browser's for the card, the worker's (UTC) for server-rendered
 * previews — so the same renewal read as Oct 29 in HST and Oct 30 in
 * UTC. One timezone everywhere, no drift.
 *
 * The one deliberate exception (W3-2 walk Finding 2, 2026-10-31): the
 * Billing PANEL passes the studio's local timezone explicitly, because
 * the studio reads its renewal and invoice dates against the Stripe
 * portal, which renders the studio's local calendar day — a UTC panel
 * disagreed with the portal by a day on the same instant. Only the
 * panel's callers pass a zone; the default above is unchanged.
 *
 * An unrecognized zone falls back to the UTC pin rather than throwing
 * inside a page load.
 *
 * @param {number | null | undefined} epochSeconds
 * @param {string} [timeZone]
 * @returns {string | null} formatted date, or null when unreadable
 */
export function formatBillingDate(epochSeconds, timeZone = 'UTC') {
	if (epochSeconds == null || Number.isNaN(Number(epochSeconds))) return null;
	const date = new Date(Number(epochSeconds) * 1000);
	try {
		return date.toLocaleDateString('en-US', {
			timeZone,
			month: 'long',
			day: 'numeric',
			year: 'numeric'
		});
	} catch {
		return date.toLocaleDateString('en-US', {
			timeZone: 'UTC',
			month: 'long',
			day: 'numeric',
			year: 'numeric'
		});
	}
}

/**
 * Read a pending scheduled-change marker off the subscription, if any.
 * @param {any} subscription
 * @returns {string | null} the Stripe subscription-schedule id, or null
 */
export function pendingScheduleId(subscription) {
	const id = subscription?.metadata?.pending_schedule;
	return typeof id === 'string' && id.length > 0 ? id : null;
}

/**
 * Build the stripe.subscriptions.update() params for the immediate path:
 * upgrades (any status) and downgrades while trialing.
 *
 * - Active upgrades: proration_behavior 'always_invoice' so the prorated
 *   difference is charged TODAY (matches "Confirm and pay"), with
 *   payment_behavior 'error_if_incomplete' so a declined card throws and
 *   the subscription stays on the old plan.
 * - Trialing: 'create_prorations' — no money has moved yet, so nothing is
 *   invoiced; the correct price simply applies from here on.
 *
 * @param {object} args
 * @param {any} [args.subscription]
 * @param {any} [args.item]
 * @param {string | null} [args.priceId]
 * @param {string | null} [args.planKey]
 * @param {'upgrade' | 'downgrade'} [args.direction]
 * @returns {object}
 */
export function buildImmediateUpdateParams({
	subscription = null,
	item = null,
	priceId = null,
	planKey = null,
	direction = 'upgrade'
}) {
	const trialing = subscription?.status === 'trialing';
	/** @type {{ items: { id: any, price: string | null }[], proration_behavior: string, metadata: any, payment_behavior?: string }} */
	const params = {
		items: [{ id: item.id, price: priceId }],
		proration_behavior: trialing ? 'create_prorations' : 'always_invoice',
		// The customer.subscription.updated webhook reads metadata.plan
		// first, so the plan syncs deterministically from this write.
		// Any scheduled-change markers are cleared: the immediate path
		// supersedes them (the action releases the schedule first).
		metadata: { ...(subscription?.metadata ?? {}), plan: planKey, pending_plan: '', pending_schedule: '' }
	};
	if (!trialing && direction === 'upgrade') {
		// Declined prorated charge => Stripe throws, subscription untouched.
		params.payment_behavior = 'error_if_incomplete';
	}
	// Stable per intent: a double-submit within the window replays the same
	// params, so a cached success is harmless (the action writes users.plan
	// itself and never trusts the response body).
	const idempotencyKey = `plan-change-${subscription?.id ?? 'none'}-${priceId}`;
	return { params, idempotencyKey };
}

/**
 * Build the stripe.subscriptionSchedules.create() params for an active
 * downgrade: current price runs to the end of the billing period, then the
 * cheaper price takes over. end_behavior 'release' detaches the schedule
 * once the new phase starts, leaving a normal subscription behind.
 *
 * @param {object} args
 * @param {string | null} [args.customerId]
 * @param {string | null} [args.currentPriceId]
 * @param {string | null} [args.priceId]
 * @param {string | null} [args.planKey]
 * @param {number | null} [args.periodEnd]
 * @returns {object}
 */
export function buildDowngradeScheduleParams({
	customerId = null,
	currentPriceId = null,
	priceId = null,
	planKey = null,
	periodEnd = null
}) {
	if (!customerId) {
		return { ok: false, error: 'No billing customer found.' };
	}
	if (!currentPriceId) {
		return { ok: false, error: 'Could not read your current billing price — contact support.' };
	}
	if (!periodEnd || Number.isNaN(Number(periodEnd))) {
		return { ok: false, error: 'Could not read your billing period — try again.' };
	}
	return {
		ok: true,
		scheduleParams: {
			customer: customerId,
			start_date: 'now',
			end_behavior: 'release',
			metadata: { target_plan: planKey },
			phases: [
				{
					items: [{ price: currentPriceId }],
					end_date: Number(periodEnd),
					proration_behavior: 'none'
				},
				{
					items: [{ price: priceId }],
					proration_behavior: 'none'
				}
			]
		}
	};
}

/**
 * Subscription metadata written right after a downgrade schedule is
 * created. plan stays on the CURRENT plan (entitlements don't change until
 * the new phase starts); pending_plan tells the
 * customer.subscription.updated webhook to resolve the plan from the
 * active price instead of the stale metadata.plan, and pending_schedule
 * lets a later change release this schedule first.
 */
/** @param {object} args @param {any} [args.subscription] @param {string | null} [args.planKey] @param {string | null} [args.currentPlanKey] @param {string | null} [args.scheduleId] */
export function downgradeMetadata({ subscription = null, planKey = null, currentPlanKey = null, scheduleId = null }) {
	return {
		...(subscription?.metadata ?? {}),
		plan: currentPlanKey,
		pending_plan: planKey,
		pending_schedule: scheduleId ?? ''
	};
}

/** Format integer cents as USD, e.g. 1240 -> "$12.40". @param {number | null | undefined} cents */
export function formatCents(cents) {
	const n = Number(cents ?? 0);
	return `$${(n / 100).toFixed(2)}`;
}

/**
 * User-facing confirmation line for a completed change.
 * @param {string} planKey
 * @param {'upgrade' | 'downgrade'} direction
 * @param {{ amountCents?: number | null, startsOn?: string | null, currentName?: string | null, trialing?: boolean }} details
 */
export function planChangeMessage(planKey, direction, details = {}) {
	const name = PLANS[/** @type {keyof typeof PLANS} */ (planKey)]?.name ?? planKey;
	const { amountCents = null, startsOn = null, currentName = null, trialing = false } = details;
	if (direction === 'upgrade') {
		if (trialing) {
			return `You're on the ${name} plan. Nothing is charged until your trial ends.`;
		}
		// amountCents is known at preview time; the confirm step keeps the
		// message generic rather than guessing the charged amount.
		if (amountCents == null) {
			return `You're on the ${name} plan. The prorated difference was charged today.`;
		}
		const due = Number(amountCents);
		return due > 0
			? `You're on the ${name} plan. ${formatCents(due)} was charged today.`
			: `You're on the ${name} plan. No charge today — the difference applies to your next invoice.`;
	}
	const when = startsOn ?? 'your next billing date';
	const kept = currentName ? ` Your ${currentName} plan stays active until then.` : '';
	return `You're set — the ${name} plan starts ${when}.${kept}`;
}
