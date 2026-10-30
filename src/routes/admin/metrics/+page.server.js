import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { calculateMRR, calculateGrossMargin, PLAN_MRR_CENTS } from '$lib/metrics.js';
import { collectedByUserId } from '$lib/observatoryBilling.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN], 'Metrics dashboard is admin-only.');

	const admin = getAdminClient();

	// Get all users with subscription data
	const { data: users, error: usersError } = await admin
		.from('users')
		.select('id, plan, subscription_status, created_at, stripe_customer_id')
		.is('deleted_at', null);

	if (usersError) throw error(500, 'Could not load user metrics.');

	const activeUsers = (users || []).filter((/** @type {{subscription_status: string}} */ u) => u.subscription_status === 'active');
	// Ruling 1 (2026-10-29): MRR counts net-collected value — a comped
	// studio contributes $0. Stripe-derived collected figures override
	// the listed-price basis per user; everyone else keeps list price.
	const collected = await collectedByUserId(users || []);
	const collectedOverrides = new Map([...collected].map(([id, v]) => [id, v.collectedCents]));
	const mrrCents = calculateMRR(users || [], collectedOverrides);
	const arrCents = mrrCents * 12;

	// Plan breakdown
	/** @type {Record<string, number>} */
	const planCounts = {};
	for (const u of activeUsers) {
		planCounts[u.plan] = (planCounts[u.plan] || 0) + 1;
	}

	// Estimated costs (update as actuals come in)
	// Stripe: 2.9% + $0.30 per transaction. Infra: ~$25/mo (Supabase + Cloudflare at scale).
	const stripeFeesCents = Math.round(mrrCents * 0.029 + activeUsers.length * 30);
	const infraCostsCents = 2500; // $25/mo estimate
	const grossMargin = calculateGrossMargin(mrrCents, stripeFeesCents, infraCostsCents);

	return {
		mrrCents,
		arrCents,
		activeCustomers: activeUsers.length,
		totalUsers: (users || []).length,
		planCounts,
		planPrices: PLAN_MRR_CENTS,
		grossMargin,
		// Placeholders for post-launch metrics (need historical data)
		churnRate: null,
		nrr: null,
		ltvCac: null,
		dauMau: null,
		nps: null
	};
}
