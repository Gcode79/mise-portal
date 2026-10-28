// POST /api/zapier/actions/create-invoice
// Zapier action: issue an invoice on an existing project.
//
// Reuses issueInvoice() — the same function the dashboard form calls — so a Zap
// and a human produce byte-identical invoices (take rate, status, activity row,
// client email, QuickBooks mirror). No second invoice-writing path exists.
//
// Requires the `write` scope.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { authenticateZapier } from '$lib/zapier.js';
import { issueInvoice, getInvoiceAgency } from '$lib/invoices.js';
import { loadSubscriptionProfile, requireStudioWriteAccess } from '$lib/subscription.js';

const MAX_CENTS = 100_000_000; // $1,000,000 — a sanity ceiling, not a plan rule.

/** @param {any} scopes @returns {boolean} */
function hasWrite(scopes) {
	return String(scopes || '').split(/\s+/).includes('write');
}

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ request }) => {
	const auth = await authenticateZapier(request);
	if ('error' in auth) {
		return new Response(JSON.stringify({ error: auth.error }), { status: 401 });
	}
	if (!hasWrite(auth.scopes)) {
		return new Response(JSON.stringify({ error: 'insufficient_scope', hint: 'Reconnect Zapier and allow write access.' }), {
			status: 403
		});
	}

	/** @type {any} */
	let body;
	try {
		body = await request.json();
	} catch {
		return new Response(JSON.stringify({ error: 'invalid_json' }), { status: 400 });
	}

	const projectId = String(body?.project_id || '');
	const amountCents = Number(body?.amount_cents);
	const dueAt = body?.due_at ? String(body.due_at) : null;
	const milestoneId = body?.milestone_id ? String(body.milestone_id) : null;

	if (!projectId) return new Response(JSON.stringify({ error: 'missing_project_id' }), { status: 400 });
	if (!Number.isFinite(amountCents) || Math.round(amountCents) < 100) {
		return new Response(JSON.stringify({ error: 'invalid_amount', hint: 'amount_cents must be at least 100.' }), { status: 400 });
	}
	if (Math.round(amountCents) > MAX_CENTS) {
		return new Response(JSON.stringify({ error: 'amount_too_large' }), { status: 400 });
	}

	const admin = getAdminClient();

	// Tenant boundary: the project must belong to the token's studio.
	const { data: project, error: projectError } = await admin
		.from('projects')
		.select('id, project_name, client_email, agency_id, is_archived')
		.eq('id', projectId)
		.eq('agency_id', auth.agencyId)
		.maybeSingle();
	if (projectError) return json({ error: 'project_lookup_failed' }, { status: 503 });
	if (!project) {
		return new Response(JSON.stringify({ error: 'project_not_found' }), { status: 404 });
	}

	if (project.is_archived) return json({ error: 'project_archived' }, { status: 409 });

	// Same subscription gate the dashboard enforces.
	const profile = await loadSubscriptionProfile(admin, auth.agencyId);
	const blocked = requireStudioWriteAccess(
		{ role: 'agency', subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
		() => true
	);
	if (blocked) return new Response(JSON.stringify({ error: 'subscription_blocked' }), { status: 402 });

	const agency = await getInvoiceAgency(admin, project.agency_id);

	try {
		const invoice = await issueInvoice({
			admin,
			project,
			agency,
			amountCents: Math.round(amountCents),
			dueAt,
			milestoneId,
			retainerLabel: body?.retainer_label ? String(body.retainer_label) : null
		});

		return json({
			id: invoice.id,
			project_id: invoice.project_id,
			amount_cents: invoice.amount_cents,
			status: invoice.status,
			due_at: invoice.due_at
		});
	} catch (e) {
		const message = /** @type {any} */ (e)?.message || 'invoice_issue_failed';
		console.error('zapier create_invoice failed:', message);
		const code = /CLIENT_CAP_EXCEEDED|STORAGE_CAP_EXCEEDED/.test(message)
			? 'limit_reached'
			: 'invoice_issue_failed';
		return new Response(JSON.stringify({ error: code, message }), { status: 422 });
	}
};