// GET /api/zapier/triggers/new-project
// Zapier trigger: a new project was created for the studio.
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
		.from('projects')
		.select('id, project_name, client_email, status, created_at')
		.eq('agency_id', auth.agencyId);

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
				project_name: row.project_name,
				client_email: row.client_email,
				status: row.status,
				created_at: row.created_at
			}),
			last ? { iso: last.created_at, id: last.id } : null
		),
		{ headers: { 'Cache-Control': 'no-store' } }
	);
};