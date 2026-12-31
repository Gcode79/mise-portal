import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { calculateMRR, calculateGrossMargin, PLAN_MRR_CENTS, revFunnel, volFunnel } from '$lib/metrics.js';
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

	// Commercial-journey funnels (Premium V2 B4): two SEPARATE families
	// (INSTRUMENTATION.md invariant) — rev_ from users + the webhook
	// ledger, vol_ from invoices + released files. Fetched and returned
	// separately; the page renders separate panels with separate
	// totals, and nothing anywhere sums across the families.
	const FUNNEL_DAYS = 30;
	const windowStart = new Date(Date.now() - FUNNEL_DAYS * 86400000).toISOString();
	const [{ data: ledgerEvents }, { data: funnelInvoices }, { data: releasedFiles }] = await Promise.all([
		admin.from('processed_stripe_events').select('type, created_at').gte('created_at', windowStart),
		admin.from('invoices').select('sent_at, paid_at, amount_cents, take_rate_bps').or(`sent_at.gte.${windowStart},paid_at.gte.${windowStart}`),
		admin.from('project_files').select('released_at').not('released_at', 'is', null).is('deleted_at', null).gte('released_at', windowStart)
	]);
	const revFunnelData = revFunnel(users || [], ledgerEvents || [], { days: FUNNEL_DAYS });
	const volFunnelData = volFunnel(funnelInvoices || [], releasedFiles || [], { days: FUNNEL_DAYS });

	return {
		revFunnel: revFunnelData,
		volFunnel: volFunnelData,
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
