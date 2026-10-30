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
		.select('id, email, studio_name, plan, subscription_status, created_at, stripe_customer_id, is_founding, founding_take_rate_bps, allow_support_access, role')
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
			projectCount: projectRows.length
		},
		summary,
		configuredRateBps: takeRateBpsForAgency(studio),
		effectiveRateBps: effectiveTakeRateBps(summary),
		invoices,
		problems
	};
}
