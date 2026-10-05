// src/lib/storageCleanup.js
//
// Sweep for the project_storage_cleanup ledger (migration 031). Deleting a
// project queues one ledger row per orphaned storage object in the same
// transaction as the row wipe; this module deletes the objects and marks
// the rows done. Two callers share it:
//
//   * the deleteProject server action, which attempts immediate cleanup
//     right after the atomic wipe (happy path leaves no orphan window);
//   * POST /api/cron/storage-cleanup, which sweeps anything left pending.
//
// Failure semantics: a failed batch keeps its rows pending with an attempt
// count and the error recorded. After MAX_ATTEMPTS the rows flip to
// 'failed' — still visible in the ledger for manual review, never silently
// dropped. Object removal is idempotent, so overlapping runs are harmless.

export const STORAGE_CLEANUP_MAX_ATTEMPTS = 10;

function nowIso() {
	return new Date().toISOString();
}

/**
 * Delete pending cleanup-ledger objects.
 *
 * @param {any} admin - service_role Supabase client (getAdminClient()).
 * @param {{ projectId?: string|null, limit?: number }} opts
 * @returns {Promise<{ ok: boolean, cleaned: number, failed: number, error?: string }>}
 */
export async function sweepStorageCleanup(admin, { projectId = null, limit = 500 } = {}) {
	let query = admin
		.from('project_storage_cleanup')
		.select('id, bucket, object_path, attempts')
		.eq('status', 'pending')
		.order('created_at', { ascending: true })
		.limit(limit);
	if (projectId) query = query.eq('project_id', projectId);

	const { data: rows, error } = await query;
	if (error) {
		console.error('storage-cleanup: ledger read failed:', error.message);
		return { ok: false, cleaned: 0, failed: 0, error: error.message };
	}
	if (!rows?.length) return { ok: true, cleaned: 0, failed: 0 };

	const byBucket = /** @type {Map<string, any[]>} */ (new Map());
	for (const row of rows) {
		if (!row?.bucket || !row?.object_path) {
			// Malformed row: mark failed now rather than retrying forever.
			await admin
				.from('project_storage_cleanup')
				.update({ status: 'failed', last_error: 'missing bucket or object_path', updated_at: nowIso() })
				.eq('id', row.id);
			continue;
		}
		if (!byBucket.has(row.bucket)) byBucket.set(row.bucket, []);
		byBucket.get(row.bucket)?.push(row);
	}

	let cleaned = 0;
	let failed = 0;

	for (const [bucket, items] of byBucket) {
		const ids = items.map((i) => i.id);
		const paths = items.map((i) => i.object_path);
		const { error: removeError } = await admin.storage.from(bucket).remove(paths);

		if (!removeError) {
			const { error: markError } = await admin
				.from('project_storage_cleanup')
				.update({ status: 'done', updated_at: nowIso() })
				.in('id', ids);
			if (markError) {
				console.error('storage-cleanup: marking done failed:', markError.message);
			}
			cleaned += items.length;
			continue;
		}

		console.error(`storage-cleanup: remove failed for bucket ${bucket}:`, removeError.message);
		for (const item of items) {
			const attempts = (item.attempts ?? 0) + 1;
			const exhausted = attempts >= STORAGE_CLEANUP_MAX_ATTEMPTS;
			await admin
				.from('project_storage_cleanup')
				.update({
					status: exhausted ? 'failed' : 'pending',
					attempts,
					last_error: String(removeError.message || removeError).slice(0, 500),
					updated_at: nowIso()
				})
				.eq('id', item.id);
			if (exhausted) failed += 1;
		}
	}

	return { ok: true, cleaned, failed };
}
