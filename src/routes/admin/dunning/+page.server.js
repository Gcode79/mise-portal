// GET /admin/dunning — the observatory dunning queue (W2-2, B4
// stream 1): studios failing to pay MISE, in the Stripe Revenue
// Recovery operator shape, rendered from the platform_dunning_events
// ledger (migration 061) plus the live past_due studio set.
//
// HISTORY NOTE: the ledger starts at the deploy that shipped it.
// Earlier failures were handled by the webhook (studios were flipped
// to past_due and emailed) but their detail was never stored, and it
// is not backfilled — the page says so where the numbers begin.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { PLANS } from '$lib/pricing.js';
import { summarizeDunning, buildDunningQueue, summarizeDisputes } from '$lib/dunning.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN], 'Dunning queue is admin-only.');

	const admin = getAdminClient();

	const { data: events } = await admin
		.from('platform_dunning_events')
		.select('event_type, agency_id, invoice_id, amount_cents, attempt_count, next_attempt_at, decline_code, dispute_id, dispute_status, dispute_due_by, event_created_at')
		.order('event_created_at', { ascending: false })
		.limit(2000);
	const ledger = events || [];

	const { data: pastDue } = await admin
		.from('users')
		.select('id, email, studio_name, plan, subscription_past_due_since')
		.eq('role', 'agency')
		.eq('subscription_status', 'past_due');

	// Studio names for dispute rows (a dispute's agency may no longer
	// be past_due, so resolve from the ledger's agency ids directly).
	const disputeAgencyIds = [...new Set(ledger.filter(/** @param {any} r */ (r) => r.dispute_id && r.agency_id).map(/** @param {any} r */ (r) => r.agency_id))];
	/** @type {Map<string, string>} */
	const nameById = new Map();
	if (disputeAgencyIds.length > 0) {
		const { data: names } = await admin.from('users').select('id, email, studio_name').in('id', disputeAgencyIds);
		for (const u of names || []) nameById.set(u.id, u.studio_name || u.email);
	}

	const queue = buildDunningQueue(
		(pastDue || []).map(/** @param {any} u */ (u) => ({
			id: u.id,
			name: u.studio_name || u.email,
			email: u.email,
			plan: PLANS[/** @type {'solo' | 'studio' | 'whitelabel'} */ (u.plan)]?.name ?? u.plan ?? '—',
			pastDueSince: u.subscription_past_due_since
		})),
		ledger
	);

	const disputes = summarizeDisputes(ledger).map((d) => ({
		disputeId: d.dispute_id,
		studioId: d.agency_id,
		studioName: d.agency_id ? (nameById.get(d.agency_id) ?? '—') : '—',
		amountCents: d.amount_cents ?? 0,
		status: d.dispute_status || '—',
		dueBy: d.dispute_due_by,
		filedAt: d.event_created_at
	}));

	return {
		summary: summarizeDunning(ledger),
		queue,
		disputes,
		ledgerEmpty: ledger.length === 0
	};
}
