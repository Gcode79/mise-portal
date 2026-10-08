// GET /api/zapier/triggers/vault-released
// Zapier trigger: locked vault files were released to a client.
//
// Written by apply_invoice_payment (SQL, migration 021) and by the
// reconciliation sweep, so this trigger covers both the payment path and the
// repair path without a JS seam — the same reason it is reliable.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { authenticateZapier, decodeCursor, zapierResult } from '$lib/zapier.js';

const LIMIT = 100;

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ request, url }) => {
	const auth = await authenticateZapier(request);
	if ('error' in auth) {
		return new Response(JSON.stringify({ error: auth.error }), {
			status: 401,
			headers: { 'Content-Type': 'application/json' }
		});
	}

	const cursor = decodeCursor(url.searchParams.get('cursor'));
	const admin = getAdminClient();

	let query = admin
		.from('project_activities')
		.select('id, project_id, action_type, description, created_at, projects!inner(project_name, client_email, agency_id)')
		.eq('action_type', 'vault_release')
		.eq('projects.agency_id', auth.agencyId);

	if (cursor) {
		query = query.or(`created_at.gt.${cursor.iso},and(created_at.eq.${cursor.iso},id.gt.${cursor.id})`);
	}

	const { data, error } = await query.order('created_at', { ascending: true }).order('id', { ascending: true }).limit(LIMIT);
	if (error) {
		return new Response(JSON.stringify({ error: 'query_failed' }), { status: 500 });
	}

	const rows = data ?? [];
	const last = rows.length ? rows[rows.length - 1] : null;

	return json(
		zapierResult(
			rows,
			(row) => ({
				id: row.id,
				project_id: row.project_id,
				project_name: row.projects?.project_name ?? null,
				client_email: row.projects?.client_email ?? null,
				description: row.description,
				released_at: row.created_at
			}),
			last ? { iso: last.created_at, id: last.id } : null
		),
		{ headers: { 'Cache-Control': 'no-store' } }
	);
};