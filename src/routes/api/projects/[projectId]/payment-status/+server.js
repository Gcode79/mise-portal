// GET /api/projects/[projectId]/payment-status
// Lightweight poll target for the post-Stripe return flow. When the return
// URL carries ?invoice_id=, it verifies THAT invoice specifically — a
// project-level "any recent payment" check can falsely confirm when the
// client has multiple invoices (pay A, return; pay B, return while A's
// paid_at is still in the window).
// Entitlement: the caller must access the project (studio, owning agency,
// or the project client) — same rule as the portal page itself.
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject, loadProjectForUser } from '$lib/vault.js';

/**
 * Count the vault files THIS payment released. The payment RPC sets
 * released_at = paid_at from the same transaction clock (v_now), so an
 * exact timestamp match isolates this payment's release: an earlier invoice
 * for the same milestone may have already released files, and those must
 * not inflate this payment's count (and a manual release or the
 * reconciler — different timestamps — doesn't belong to this payment).
 * The client banner branches on it so it never claims "your files are
 * ready" when this payment released nothing.
 * @param {any} admin
 * @param {string} projectId
 * @param {string | null} milestoneId
 * @param {string} paidAt
 * @returns {Promise<number>}
 */
async function countReleasedFiles(admin, projectId, milestoneId, paidAt) {
	const base = () =>
		admin
			.from('project_files')
			.select('id', { count: 'exact', head: true })
			.eq('project_id', projectId)
			.eq('is_vault', true)
			.not('released_at', 'is', null)
			.eq('released_at', paidAt)
			.is('deleted_at', null);
	const fallbackUnscoped = async () => {
		const { count } = await base();
		return count ?? 0;
	};
	// milestone_id only exists once migration 014 is applied — a schema
	// error falls back to the unscoped count rather than 500ing.
	if (milestoneId) {
		const { count, error: qerr } = await base().eq('milestone_id', milestoneId);
		if (qerr) {
			if (/milestone_id/i.test(qerr.message || '')) return fallbackUnscoped();
			throw qerr;
		}
		return count ?? 0;
	}
	const { count, error: qerr } = await base().is('milestone_id', null);
	if (qerr) {
		if (/milestone_id/i.test(qerr.message || '')) return fallbackUnscoped();
		throw qerr;
	}
	return count ?? 0;
}

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ params, locals, url }) => {
	if (!locals.user) throw error(401, 'Not signed in.');

	const client = locals.supabase;
	// Member fallback: magic-invite members have no leg in the user-scoped
	// projects RLS policy (see loadProjectForUser).
	const { project } = await loadProjectForUser(client, locals.user, params.projectId);
	if (!project) throw error(404, 'Not found.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this project.');

	const admin = getAdminClient();
	const invoiceId = url.searchParams.get('invoice_id');
	if (invoiceId) {
		// Specific-invoice verification: the exact invoice from the return URL.
		// milestone_id only exists once migration 014 is applied — retry
		// without it on a schema error rather than 500ing.
		let data, qerr;
		({ data, error: qerr } = await admin
			.from('invoices')
			.select('id, milestone_id, paid_at')
			.eq('project_id', project.id)
			.eq('id', invoiceId)
			.eq('status', 'paid')
			.limit(1));
		if (qerr && /milestone_id/i.test(qerr.message || '')) {
			({ data, error: qerr } = await admin
				.from('invoices')
				.select('id, paid_at')
				.eq('project_id', project.id)
				.eq('id', invoiceId)
				.eq('status', 'paid')
				.limit(1));
		}
		if (qerr) throw error(500, 'Status check failed.');
		if ((data?.length ?? 0) === 0) return json({ recentlyPaid: false, released_count: 0 });
		// released_count counts only files released by THIS payment
		// (released_at = this invoice's paid_at — see countReleasedFiles),
		// so the banner only claims "your files are ready" when the payment
		// actually released something.
		const inv = data[0];
		const releasedCount = await countReleasedFiles(admin, project.id, inv?.milestone_id ?? null, inv?.paid_at);
		return json({ recentlyPaid: true, released_count: releasedCount });
	}

	// Legacy fallback: any invoice on the project paid in the last 15 minutes.
	// Uses the most recent paid invoice's own paid_at as the release
	// timestamp, so only that payment's release counts.
	const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
	let legacyData, legacyErr;
	({ data: legacyData, error: legacyErr } = await admin
		.from('invoices')
		.select('id, milestone_id, paid_at')
		.eq('project_id', project.id)
		.eq('status', 'paid')
		.gt('paid_at', cutoff)
		.order('paid_at', { ascending: false })
		.limit(1));
	if (legacyErr && /milestone_id/i.test(legacyErr.message || '')) {
		({ data: legacyData, error: legacyErr } = await admin
			.from('invoices')
			.select('id, paid_at')
			.eq('project_id', project.id)
			.eq('status', 'paid')
			.gt('paid_at', cutoff)
			.order('paid_at', { ascending: false })
			.limit(1));
	}
	if (legacyErr) throw error(500, 'Status check failed.');

	if ((legacyData?.length ?? 0) === 0) return json({ recentlyPaid: false, released_count: 0 });
	const legacyInv = legacyData[0];
	const releasedCount = await countReleasedFiles(admin, project.id, legacyInv?.milestone_id ?? null, legacyInv?.paid_at);
	return json({ recentlyPaid: true, released_count: releasedCount });
};
