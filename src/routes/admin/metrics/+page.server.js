import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { calculateMRR, calculateGrossMargin, PLAN_MRR_CENTS } from '$lib/metrics.js';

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
		.select('id, plan, subscription_status, created_at')
		.neq('deleted_at', null);

	if (usersError) throw error(500, 'Could not load user metrics.');

	const activeUsers = (users || []).filter((/** @type {{subscription_status: string}} */ u) => u.subscription_status === 'active');
	const mrrCents = calculateMRR(users || []);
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
