// POST /api/cron/storage-cleanup
//
// Scheduled sweep: delete storage objects orphaned by project deletion.
// The delete_project RPC (migration 031) queues one row per object in the
// project_storage_cleanup ledger in the same transaction as the row wipe;
// this endpoint deletes the objects and marks rows done. The delete action
// also attempts immediate cleanup, so this sweep normally finds little to
// do — it is the durability backstop, not the primary path.
//
// Guard: Authorization: Bearer <CRON_SECRET>, same secret as the other
// cron routes. Without it the endpoint refuses to run.
//
// Suggested cadence: every 15 minutes. Orphaned objects are invisible to
// users (their project is gone); the sweep just reclaims the bytes.
import { json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { requireCronSecret } from '$lib/cron.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { sweepStorageCleanup } from '$lib/storageCleanup.js';

export const POST = async ({ request }) => {
	const { env } = serverEnv();
	const guard = requireCronSecret(request, env);
	if (!guard.ok) {
		return json({ error: guard.error }, { status: guard.status });
	}

	const admin = getAdminClient();
	const result = await sweepStorageCleanup(admin, { limit: 500 });
	if (!result.ok) {
		return json({ error: result.error || 'Ledger read failed.' }, { status: 500 });
	}
	return json({ ok: true, cleaned: result.cleaned, failed: result.failed });
};
