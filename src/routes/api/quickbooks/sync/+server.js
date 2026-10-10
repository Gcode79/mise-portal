// POST /api/quickbooks/sync
// Manual re-push of one Mise invoice to QuickBooks. This is the operator
// escape hatch: sync runs on the invoice lifecycle seams, but when mapping is
// wrong (wrong Item, wrong Customer) the studio must be able to fix and replay
// without us shipping a redeploy.
import { error, json } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_QUICKBOOKS_SYNC } from '$lib/features.js';
import { syncInvoiceToQbo } from '$lib/qboSync.js';
import { loadProjectForUser, canAccessProject, canManageVault } from '$lib/vault.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ locals, request }) => {
	if (!(await isFeatureEnabled(FLAG_QUICKBOOKS_SYNC))) {
		throw error(404, 'QuickBooks sync is not available.');
	}
	if (!locals.user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'QuickBooks sync is for studio accounts.');

	let body;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Missing request body.');
	}
	const invoiceId = typeof body?.invoiceId === 'string' ? body.invoiceId : '';
	const event = ['created', 'paid', 'voided'].includes(body?.event) ? body.event : 'created';
	if (!invoiceId) throw error(400, 'Missing invoiceId.');

	const admin = getAdminClient();
	const { data: invoice } = await admin
		.from('invoices')
		.select('id, project_id, agency_id, amount_cents, sent_at, due_at, status')
		.eq('id', invoiceId)
		.maybeSingle();
	if (!invoice) throw error(404, 'Invoice not found.');

	// Only the owning studio may push their own invoice.
	const { project } = await loadProjectForUser(locals.supabase, locals.user, invoice.project_id);
	if (!project) throw error(404, 'Project not found.');
	const access = await canAccessProject(locals.supabase, locals.user, project);
	if (!access.allowed || !canManageVault(access)) {
		throw error(403, 'You do not have access to this project.');
	}

	// clientName is the BUYER's QBO DisplayName. No buyer-name field exists
	// yet, so pass null: the payload falls back to the client email. Never
	// use the selling studio's studio_name here.
	const result = await syncInvoiceToQbo({
		agencyId: invoice.agency_id,
		invoice,
		project,
		event,
		clientName: null
	});

	return json({ ok: result.synced, ...result });
};