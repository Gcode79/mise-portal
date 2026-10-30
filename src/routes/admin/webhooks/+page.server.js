// GET /admin/webhooks — webhook health (W2-6), display-only.
//
// Source: processed_stripe_events, the idempotency ledger both
// webhook endpoints claim into AFTER an event is handled
// successfully (claim-after design). Aggregated by the
// webhook_event_stats view (migration 063) and shaped in
// src/lib/webhookHealth.js, with the W2-2 dunning ledger alongside
// as the handled-detail subset.
//
// The panel's honesty contract (scope W2-6): counts exist only
// where events are actually stored, and the blind spots are labeled
// on the page — failed deliveries leave no claim row, payloads were
// never stored, Stripe-side attempt history lives only in Stripe,
// and handler error logs are not retained. No health score is
// computed from data this thin.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { shapeWebhookStats, summarizeLedgerEvents } from '$lib/webhookHealth.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN], 'Webhook health is admin-only.');

	const admin = getAdminClient();

	const { data: statRows } = await admin
		.from('webhook_event_stats')
		.select('type, total, last_24h, last_7d, last_at');
	const stats = shapeWebhookStats(statRows ?? []);

	const { data: ledgerRows } = await admin
		.from('platform_dunning_events')
		.select('event_type, event_created_at')
		.order('event_created_at', { ascending: false })
		.limit(2000);
	const ledger = summarizeLedgerEvents(ledgerRows ?? []);

	return { stats, ledger, ledgerCapped: (ledgerRows ?? []).length >= 2000 };
}
