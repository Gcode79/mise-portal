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
import { canAccessProject } from '$lib/vault.js';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ params, locals, url }) => {
	if (!locals.user) throw error(401, 'Not signed in.');

	const client = locals.supabase;
	const { data: project } = await client.from('projects').select('*').eq('id', params.projectId).single();
	if (!project) throw error(404, 'Not found.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this project.');

	const admin = getAdminClient();
	const invoiceId = url.searchParams.get('invoice_id');
	if (invoiceId) {
		// Specific-invoice verification: the exact invoice from the return URL.
		const { data, error: qerr } = await admin
			.from('invoices')
			.select('id')
			.eq('project_id', project.id)
			.eq('id', invoiceId)
			.eq('status', 'paid')
			.limit(1);
		if (qerr) throw error(500, 'Status check failed.');
		return json({ recentlyPaid: (data?.length ?? 0) > 0 });
	}

	// Legacy fallback: any invoice on the project paid in the last 15 minutes.
	const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
	const { data, error: qerr } = await admin
		.from('invoices')
		.select('id')
		.eq('project_id', project.id)
		.eq('status', 'paid')
		.gt('paid_at', cutoff)
		.limit(1);
	if (qerr) throw error(500, 'Status check failed.');

	return json({ recentlyPaid: (data?.length ?? 0) > 0 });
};
