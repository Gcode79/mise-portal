// POST /api/invoices/[id]/checkout
// Returns a fresh Stripe Checkout URL for a sent/overdue invoice.
// Entitlement: the caller must access the invoice's project (studio, owning
// agency, or the project client). The invoice is looked up scoped to the
// project id supplied in the body — the URL id alone is never trusted.
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject, isClientSuspended, loadProjectForUser } from '$lib/vault.js';
import { getProjectInvoice, createCheckoutSession } from '$lib/invoices.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ params, request, locals, url }) => {
	if (!locals.user) throw error(401, 'Not signed in.');

	let body;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Invalid request.');
	}
	const projectId = body?.project_id;
	if (!projectId || typeof projectId !== 'string') {
		throw error(400, 'Missing project id.');
	}

	const client = locals.supabase;
	// Magic-invite members have no leg in the user-scoped projects RLS
	// policy — without the member fallback they 404 here even though the
	// project page (their portal) shows them the invoice. This is the pay
	// path; members must reach it.
	const { project } = await loadProjectForUser(client, locals.user, projectId);
	if (!project) throw error(404, 'Not found.');

	// Archived projects are read-only history: no new payments. JS property
	// check (not a query filter) — is_archived may not exist pre-migration-
	// 016, and a missing-column filter would 500; a check on a possibly-
	// undefined property is safe.
	if (project.is_archived) throw error(410, 'This project is archived — its invoices can no longer be paid.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this project.');
	// Suspended client leg: uniform denial. The wall directs the client to
	// the studio; the owner reinstates with one click once paid.
	if (isClientSuspended(project, access)) throw error(403, 'Client access to this project is suspended.');

	const admin = getAdminClient();
	const invoice = await getProjectInvoice(admin, params.id, project.id);
	if (!invoice) throw error(404, 'Invoice not found.');

	try {
		// The signed-in payer's email rides along so the money emails reach
		// the actual payer (magic-invite members can pay; client_email may
		// be someone else). Persisted best-effort on the invoice row.
		const checkoutUrl = await createCheckoutSession({
			admin,
			invoice,
			project,
			origin: url.origin,
			payerEmail: locals.user.email ?? null
		});
		return json({ url: checkoutUrl });
	} catch (err) {
		console.error('invoice checkout failed:', err);
		throw error(400, err instanceof Error ? err.message : 'Could not start checkout.');
	}
};
