// GET /admin/studios/[id] — the per-studio money drill-down (W2-1).
// The observatory row is the door; this page is the room: the studio's
// subscription (plan, status, collected — the Ruling 1 derivation),
// every invoice with its fee/net split where paid, and B4 stream 2 —
// the studio's CLIENT-invoice payment problems, which live ONLY here,
// never in the observatory dunning queue (that queue is stream 1:
// studios failing to pay Mise).
//
// Money parity is structural: the header figures come from
// summarizeStudioInvoices, the same function the observatory rows use.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { PLANS } from '$lib/pricing.js';
import { errorText } from '$lib/log.js';
import { summarizeStudioInvoices, invoiceFeeCents, effectiveTakeRateBps } from '$lib/studioMoney.js';
import { takeRateBpsForAgency } from '$lib/billing.js';
import { collectedByUserId } from '$lib/observatoryBilling.js';
import { matchFailedLiveInvoices } from '$lib/invoices.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ params, locals }) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN], 'Studio drill-down is admin-only.');

	const admin = getAdminClient();
	const { data: studio } = await admin
		.from('users')
		.select('id, email, studio_name, plan, subscription_status, created_at, stripe_customer_id, is_founding, founding_take_rate_bps, allow_support_access, role, suspended_at')
		.eq('id', params.id)
		.maybeSingle();
	if (!studio || studio.role !== 'agency') throw error(404, 'Studio not found.');

	const { data: projects } = await admin
		.from('projects')
		.select('id, project_name, client_email, created_at')
		.eq('agency_id', studio.id);
	const projectRows = projects || [];
	const projectNameById = new Map(projectRows.map(/** @param {{ id: string, project_name: string }} p */ (p) => [p.id, p.project_name]));
	const projectIds = projectRows.map(/** @param {{ id: string }} p */ (p) => p.id);

	/** @type {any[]} */
	let invoiceRows = [];
	/** @type {any[]} */
	let failureRows = [];
	if (projectIds.length > 0) {
		const { data: inv } = await admin
			.from('invoices')
			.select('id, project_id, amount_cents, currency, status, take_rate_bps, created_at, sent_at, due_at, paid_at, project_milestones(title)')
			.in('project_id', projectIds)
			.order('created_at', { ascending: false });
		invoiceRows = inv || [];
		const { data: fails } = await admin
			.from('project_activities')
			.select('project_id, description, created_at')
			.eq('action_type', 'invoice_payment_failed')
			.in('project_id', projectIds)
			.order('created_at', { ascending: false })
			.limit(200);
		failureRows = fails || [];
	}

	const summary = summarizeStudioInvoices(invoiceRows);

	// B4 stream 2, derived exactly as the studio's own project surface
	// derives it: an open invoice (sent/overdue) whose id appears in an
	// invoice_payment_failed activity has a failed payment on record.
	const failedIds = new Set(
		matchFailedLiveInvoices(
			invoiceRows.filter(/** @param {any} i */ (i) => i.status === 'sent' || i.status === 'overdue').map(/** @param {any} i */ (i) => i.id),
			failureRows.map(/** @param {any} r */ (r) => r.description || '')
		)
	);

	const collected = await collectedByUserId([studio]);
	const billing = collected.get(studio.id);

	/** @type {'solo' | 'studio' | 'whitelabel' | null} */
	const planKey =
		studio.plan && PLANS[/** @type {'solo' | 'studio' | 'whitelabel'} */ (studio.plan)]
			? /** @type {'solo' | 'studio' | 'whitelabel'} */ (studio.plan)
			: null;

	const invoices = invoiceRows.map(/** @param {any} inv */ (inv) => {
		const paid = inv.status === 'paid';
		const fee = paid ? invoiceFeeCents(inv) : null;
		return {
			id: inv.id,
			ref: String(inv.id).slice(0, 8),
			projectName: projectNameById.get(inv.project_id) || '—',
			milestoneTitle: inv.project_milestones?.title || null,
			status: inv.status,
			createdAt: inv.created_at,
			sentAt: inv.sent_at,
			dueAt: inv.due_at,
			paidAt: inv.paid_at,
			amountCents: inv.amount_cents ?? 0,
			feeCents: fee,
			netCents: paid ? (inv.amount_cents ?? 0) - (fee ?? 0) : null,
			failed: failedIds.has(inv.id)
		};
	});

	const problems = invoices
		.filter((i) => i.status === 'overdue' || i.failed)
		.map((i) => ({
			...i,
			problem: i.status === 'overdue' && i.failed ? 'Overdue · payment failed' : i.status === 'overdue' ? 'Overdue' : 'Payment failed'
		}));

	return {
		studio: {
			id: studio.id,
			name: studio.studio_name || studio.email,
			email: studio.email,
			planName: planKey ? PLANS[planKey].name : studio.plan || '—',
			planPrice: planKey ? PLANS[planKey].price : 0,
			planUnrecognized: !planKey,
			subscriptionStatus: studio.subscription_status || 'unknown',
			memberSince: studio.created_at,
			comped: billing?.comped ?? false,
			collectedCents: billing ? billing.collectedCents : null,
			supportAllowed: studio.allow_support_access === true,
			suspendedAt: studio.suspended_at ?? null,
			projectCount: projectRows.length
		},
		planOptions: PLAN_ORDER.map((k) => { const key = /** @type {'solo' | 'studio' | 'whitelabel'} */ (k); return { key, name: PLANS[key].name, price: PLANS[key].price }; }),
		summary,
		configuredRateBps: takeRateBpsForAgency(studio),
		effectiveRateBps: effectiveTakeRateBps(summary),
		invoices,
		problems
	};
}

// ------------------------------------------------------------------
// W2-5 studio controls. Building them is engineering; USING one on a
// real account is the operator's deliberate act — so every action
// re-verifies the target server-side (canControlStudio), confirms in
// the UI, and writes an admin_actions row on success. Plan changes
// are IMMEDIATE with Stripe proration, reusing the self-serve
// machinery (validatePlanChange / assertSubscriptionChangeable /
// buildImmediateUpdateParams); scheduled period-end changes remain
// the studio's own Settings path.
// ------------------------------------------------------------------

import { fail } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { platformStripe } from '$lib/connect.js';
import { PLAN_ORDER } from '$lib/pricing.js';
import { resolveSubscriptionPlan } from '$lib/stripePlans.js';
import { validatePlanChange, assertSubscriptionChangeable, buildImmediateUpdateParams, pendingScheduleId } from '$lib/planChange.js';
import { canControlStudio, findOrCreateCompCoupon, COMP_COUPON_ID } from '$lib/studioControls.js';
import { logAdminAction } from '$lib/adminAudit.js';

/**
 * Shared prelude for every control action: admin role, target row,
 * and the control guard.
 * @param {any} locals
 * @param {string} studioId
 */
async function controlContext(locals, studioId) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');
	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN], 'Studio controls are admin-only.');
	const admin = getAdminClient();
	const { data: studio } = await admin
		.from('users')
		.select('id, email, studio_name, role, plan, stripe_customer_id, suspended_at')
		.eq('id', studioId)
		.maybeSingle();
	const guard = canControlStudio(user, studio);
	if (!guard.ok) return { guardError: guard.error };
	return { admin, studio, user, studioName: studio.studio_name || studio.email };
}

/**
 * The studio's live subscription (first active/trialing), with the
 * platform Stripe client. Null subscription when none exists.
 * @param {{ stripe_customer_id?: string | null }} studio
 */
async function studioSubscription(studio) {
	if (!studio.stripe_customer_id) return { stripe: null, subscription: null };
	const stripe = platformStripe();
	const { data } = await stripe.subscriptions.list({ customer: studio.stripe_customer_id, limit: 10 });
	const subscription = (data ?? []).find((s) => s.status === 'active' || s.status === 'trialing') ?? null;
	return { stripe, subscription };
}

/** @type {import('./$types').Actions} */
export const actions = {
	suspendStudio: async ({ params, locals }) => {
		const ctx = await controlContext(locals, params.id);
		if ('guardError' in ctx) return fail(400, { controlError: ctx.guardError });
		const { admin, studio, user, studioName } = ctx;
		if (studio.suspended_at) return fail(400, { controlError: `${studioName} is already suspended.` });
		const { error: dbError } = await admin
			.from('users')
			.update({ suspended_at: new Date().toISOString() })
			.eq('id', studio.id);
		if (dbError) { console.error('studio suspension failed:', errorText(dbError)); return fail(500, { controlError: 'Suspension failed. Please try again.' }); }
		await logAdminAction(admin, { adminId: user.id, action: 'Studio suspended', target: `${studioName} (${studio.email})` });
		return { controlDone: `${studioName} is suspended — their workspace sign-in is blocked.` };
	},

	reinstateStudio: async ({ params, locals }) => {
		const ctx = await controlContext(locals, params.id);
		if ('guardError' in ctx) return fail(400, { controlError: ctx.guardError });
		const { admin, studio, user, studioName } = ctx;
		if (!studio.suspended_at) return fail(400, { controlError: `${studioName} is not suspended.` });
		const { error: dbError } = await admin.from('users').update({ suspended_at: null }).eq('id', studio.id);
		if (dbError) { console.error('studio reinstatement failed:', errorText(dbError)); return fail(500, { controlError: 'Reinstatement failed. Please try again.' }); }
		await logAdminAction(admin, { adminId: user.id, action: 'Studio reinstated', target: `${studioName} (${studio.email})` });
		return { controlDone: `${studioName} is reinstated — their workspace sign-in works again.` };
	},

	applyComp: async ({ params, locals }) => {
		const ctx = await controlContext(locals, params.id);
		if ('guardError' in ctx) return fail(400, { controlError: ctx.guardError });
		const { admin, studio, user, studioName } = ctx;
		const { stripe, subscription } = await studioSubscription(studio);
		if (!stripe || !subscription) return fail(400, { controlError: `${studioName} has no active Stripe subscription to comp.` });
		try {
			const couponId = await findOrCreateCompCoupon(stripe);
			await stripe.subscriptions.update(subscription.id, { discounts: [{ coupon: couponId }] });
		} catch (e) {
			console.error('applyComp Stripe call failed:', errorText(e));
			return fail(500, { controlError: 'Comp failed. Please try again.' });
		}
		await logAdminAction(admin, { adminId: user.id, action: 'Studio comp applied', target: `${studioName} (${studio.email}) coupon ${COMP_COUPON_ID}` });
		return { controlDone: `${studioName} is comped — 100% off while the comp is on.` };
	},

	removeComp: async ({ params, locals }) => {
		const ctx = await controlContext(locals, params.id);
		if ('guardError' in ctx) return fail(400, { controlError: ctx.guardError });
		const { admin, studio, user, studioName } = ctx;
		const { stripe, subscription } = await studioSubscription(studio);
		if (!stripe || !subscription) return fail(400, { controlError: `${studioName} has no active Stripe subscription.` });
		try {
			await stripe.subscriptions.update(subscription.id, { discounts: [] });
		} catch (e) {
			console.error('removeComp Stripe call failed:', errorText(e));
			return fail(500, { controlError: 'Comp removal failed. Please try again.' });
		}
		await logAdminAction(admin, { adminId: user.id, action: 'Studio comp removed', target: `${studioName} (${studio.email})` });
		return { controlDone: `Comp removed for ${studioName} — normal billing resumes at the next invoice.` };
	},

	changePlan: async ({ params, locals, request }) => {
		const ctx = await controlContext(locals, params.id);
		if ('guardError' in ctx) return fail(400, { controlError: ctx.guardError });
		const { admin, studio, user, studioName } = ctx;
		const formData = await request.formData();
		const requestedPlan = (formData.get('plan') || '').toString();
		const { env } = serverEnv();
		const { stripe, subscription } = await studioSubscription(studio);
		if (!stripe || !subscription) return fail(400, { controlError: `${studioName} has no active Stripe subscription to change.` });

		const currentPlan = resolveSubscriptionPlan(subscription, env) ?? studio.plan ?? null;
		if (requestedPlan && requestedPlan === currentPlan) {
			return fail(400, { controlError: `${studioName} is already on the ${PLANS[/** @type {'solo' | 'studio' | 'whitelabel'} */ (requestedPlan)]?.name ?? requestedPlan} plan.` });
		}
		const validation = /** @type {any} */ (validatePlanChange({ currentPlan, requestedPlan, env }));
		if (!validation.ok) return fail(400, { controlError: validation.error });
		const guard = /** @type {any} */ (assertSubscriptionChangeable({ subscription, priceId: validation.priceId }));
		if (!guard.ok) {
			if (subscription.status !== 'active' && subscription.status !== 'trialing') {
				return fail(400, { controlError: `${studioName}'s subscription is ${subscription.status} — resolve that in Stripe before changing plans.` });
			}
			if (subscription.cancel_at_period_end) {
				return fail(400, { controlError: `${studioName}'s subscription is set to cancel at period end — reactivate it in Stripe before changing plans.` });
			}
			return fail(400, { controlError: guard.error ?? 'This subscription cannot be changed.' });
		}

		// A pending scheduled change is superseded by the immediate one
		// (the self-serve action's pattern): release it first.
		const pendingId = pendingScheduleId(subscription);
		if (pendingId) {
			try {
				await stripe.subscriptionSchedules.release(pendingId);
				await stripe.subscriptions.update(subscription.id, {
					metadata: { ...(subscription.metadata ?? {}), pending_plan: '', pending_schedule: '' }
				});
			} catch (e) {
				console.error('admin changePlan: pending schedule release failed (proceeding):', /** @type {any} */ (e)?.message ?? e);
			}
		}

		const { params: updateParams, idempotencyKey } = /** @type {{ params: any, idempotencyKey: string }} */ (
			buildImmediateUpdateParams({
				subscription,
				item: guard.item,
				priceId: validation.priceId,
				planKey: validation.planKey,
				direction: validation.direction
			})
		);
		try {
			await stripe.subscriptions.update(subscription.id, updateParams, { idempotencyKey });
		} catch (e) {
			const cardProblem = /** @type {any} */ (e)?.type === 'StripeCardError';
			return fail(cardProblem ? 402 : 500, {
				controlError: cardProblem
					? `${studioName}'s card could not be charged — the plan has not changed.`
					: `The plan change failed at Stripe. ${studioName}'s plan has not changed.`
			});
		}

		// Optimistic plan write (the webhook confirms from metadata).
		const { error: dbErr } = await admin.from('users').update({ plan: validation.planKey }).eq('id', studio.id);
		if (dbErr) console.error('admin changePlan: plan write failed, webhook will sync:', errorText(dbErr));

		await logAdminAction(admin, {
			adminId: user.id,
			action: 'Studio plan changed',
			target: `${studioName} (${studio.email}) ${currentPlan ?? 'none'} -> ${validation.planKey}`
		});
		return { controlDone: `${studioName} is now on the ${PLANS[/** @type {'solo' | 'studio' | 'whitelabel'} */ (validation.planKey)].name} plan (immediate, with Stripe proration).` };
	}
};
