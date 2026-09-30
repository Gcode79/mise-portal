// POST /api/cron/retainer-invoices
//
// Scheduled sweep: issue due retainer invoices so monthly billing runs
// itself. Fired by an external cron hitting this endpoint daily.
//
// Guard: Authorization: Bearer <CRON_SECRET> (shared helper in $lib/cron.js).
//
// Money-safety: the sweep only CREATES invoices via issueInvoice() — the
// single money funnel (Connect account, take-rate math, Checkout). It never
// charges anything. Claim-before-issue ordering means concurrent sweeps
// can't double-issue; a failed issuance records last_error + a project
// activity and never advances silently.
import { json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { requireCronSecret } from '$lib/cron.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { runRetainerSweep } from '$lib/retainers.js';

export const POST = async ({ request }) => {
	const { env } = serverEnv();
	const guard = requireCronSecret(request, env);
	if (!guard.ok) {
		return json({ error: guard.error }, { status: guard.status });
	}

	const admin = getAdminClient();
	try {
		const result = await runRetainerSweep(admin);
		return json({ ok: true, ...result });
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Sweep failed.';
		console.error('retainer-invoices:', message);
		return json({ error: message }, { status: 500 });
	}
};
