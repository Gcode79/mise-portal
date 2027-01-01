// POST /api/invoices/[id]/checkout
// Returns a fresh Stripe Checkout URL for a sent/overdue invoice.
// Entitlement: the caller must access the invoice's project (studio, owning
// agency, or the project client). The invoice is looked up scoped to the
// project id supplied in the body — the URL id alone is never trusted.
import { errorText } from '../../../../../lib/log.js';
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject, isClientSuspended, loadProjectForUser } from '$lib/vault.js';
import { getProjectInvoice, createCheckoutSession } from '$lib/invoices.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';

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
	// A01: a support-view verdict is READ-ONLY — it must never reach
	// checkout creation. The sibling mutating routes (invites,
	// messages, contracts) already refuse it with the B1 string; this
	// route was the gap (it checked allowed and nothing else).
	if (access.supportView) throw error(403, SUPPORT_VIEW_BLOCK_REASON);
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
		console.error('invoice checkout failed:', errorText(err));
		// Defense-in-depth: only hand-written, client-safe messages pass
		// through. Anything unexpected (bugs, network errors, SDK changes)
		// gets the generic message — raw internals never reach the client.
		const msg = err instanceof Error ? err.message : '';
		const safe =
			/^Invoice is .*; only sent or overdue invoices can be paid\.$/.test(msg) ||
			/^Invoice has no connected account\.$/.test(msg) ||
			/^Invoice not found on this project\.$/.test(msg) ||
			/^Could not verify the existing checkout session/.test(msg) ||
			/^A payment for this invoice is already processing/.test(msg) ||
			/^Could not record the checkout session\.$/.test(msg) ||
			/^Could not start checkout — please try again/.test(msg);
		throw error(400, safe ? msg : 'Could not start checkout — please try again, or contact your studio if it keeps failing.');
	}
};
