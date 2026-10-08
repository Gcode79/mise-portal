// POST /api/zapier/actions/create-project
// Zapier action: create a project for the connected studio.
//
// Requires the `write` scope.
//
// Validation mirrors dashboard/new's rules. It is duplicated rather than shared
// because dashboard/new validates inside a form action; extracting a shared
// validator is the right follow-up (see the docs note) but changing a working
// creation path in the same commit that adds a third party caller is how the
// two drift. The atomics that actually protect the studio — the per-plan client
// cap trigger and the storage cap — stay in the database either way.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { authenticateZapier } from '$lib/zapier.js';
import { loadSubscriptionProfile, requireStudioWriteAccess } from '$lib/subscription.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_NAME = 120;
const MAX_EMAIL = 254;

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

	const projectName = String(body?.project_name || '').trim();
	const clientEmail = String(body?.client_email || '').trim().toLowerCase();
	const brandColor = String(body?.brand_color || '#171717').trim();
	const logoUrl = body?.logo_url ? String(body.logo_url).trim() : '';

	const fail400 = (/** @type {string} */ error) =>
		new Response(JSON.stringify({ error }), { status: 400 });

	if (!projectName) return fail400('missing_project_name');
	if (projectName.length > MAX_NAME) return fail400('project_name_too_long');
	if (!clientEmail) return fail400('missing_client_email');
	if (clientEmail.length > MAX_EMAIL || !EMAIL_RE.test(clientEmail)) {
		return fail400('invalid_client_email');
	}
	// client_email is the access key for dashboard/[id] and project/[id]; a
	// project without one is a dead end.
	if (clientEmail === String(auth.studioEmail || '').toLowerCase()) {
		return fail400('client_email_is_self');
	}
	if (logoUrl && !/^https?:\/\//i.test(logoUrl)) return fail400('invalid_logo_url');

	const admin = getAdminClient();

	const profile = await loadSubscriptionProfile(admin, auth.agencyId);
	const blocked = requireStudioWriteAccess(
		{ role: 'agency', subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since },
		/** @type {any} */ (() => { const e = new Error('subscription'); /** @type {any} */ (e).status = 402; throw e; })
	);
	if (blocked) return new Response(JSON.stringify({ error: 'subscription_blocked' }), { status: 402 });

	try {
		const { data, error } = await admin
			.from('projects')
			.insert({
				project_name: projectName,
				client_email: clientEmail,
				brand_color: brandColor,
				logo_url: logoUrl || null,
				status: 'active',
				client_id: null,
				// Taken from the token's studio, never from the request body.
				agency_id: auth.agencyId
			})
			.select('id, project_name, client_email, status, created_at')
			.single();

		if (error) {
			console.error('zapier create_project failed:', error.message, error.code);
			// trg_client_cap (migration 015) enforces the per-plan client cap
			// atomically. Report it as a limit, not a generic failure.
			if (/CLIENT_CAP_EXCEEDED/.test(error.message || '')) {
				return new Response(
					JSON.stringify({ error: 'client_cap_reached', message: 'Your plan client cap was reached.' }),
					{ status: 422 }
				);
			}
			return new Response(JSON.stringify({ error: 'project_create_failed' }), { status: 500 });
		}

		await admin.from('project_activities').insert({
			project_id: data.id,
			action_type: 'project_created',
			description: `Created via Zapier by ${auth.studioEmail ?? 'a connected studio'}`
		});

		return json({
			id: data.id,
			project_name: data.project_name,
			client_email: data.client_email,
			status: data.status,
			created_at: data.created_at
		});
	} catch (e) {
		console.error('zapier create_project threw:', /** @type {any} */ (e)?.message);
		return new Response(JSON.stringify({ error: 'project_create_failed' }), { status: 500 });
	}
};