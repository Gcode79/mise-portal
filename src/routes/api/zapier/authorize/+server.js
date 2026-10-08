// GET /api/zapier/authorize
// Entry point of the OAuth2 flow. Zapier redirects a signed-in studio here.
//
// This route ONLY validates the request and forwards to a consent screen. It
// must never grant anything itself: an earlier draft let a GET param
// (?approved=1) mint the code, which meant a crafted link could hand a studio's
// data to Zapier with no deliberate click. Granting now requires the POST in
// src/routes/settings/zapier/authorize/+page.server.js.
import { error, redirect } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_ZAPIER_API } from '$lib/features.js';
import { ZAPIER_SCOPES, isRedirectUriAllowed } from '$lib/zapier.js';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals, url }) => {
	if (!(await isFeatureEnabled(FLAG_ZAPIER_API))) {
		throw error(404, 'The Zapier integration is not available.');
	}
	if (!locals.user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Zapier is for studio accounts.');

	const clientId = url.searchParams.get('client_id') ?? '';
	const redirectUri = url.searchParams.get('redirect_uri') ?? '';
	if (!clientId) throw error(400, 'Missing client_id.');
	if (!redirectUri) throw error(400, 'Missing redirect_uri.');

	// Only allowlisted Zapier apps may reach the consent screen. An unknown
	// client_id is refused outright rather than offered a grant.
	const { data: client } = await getAdminClient()
		.from('zapier_clients')
		.select('client_id, display_name, redirect_uris')
		.eq('client_id', clientId)
		.eq('active', true)
		.maybeSingle();
	if (!client) throw error(400, 'Unknown Zapier client_id.');
	if (!isRedirectUriAllowed(client.redirect_uris, redirectUri)) {
		throw error(400, 'Unregistered redirect_uri.');
	}

	const requested = (url.searchParams.get('scope') ?? '').split(/\s+/).filter(Boolean);
	const scopes = ZAPIER_SCOPES.filter((s) => requested.includes(s));

	// Carry the OAuth parameters to the consent screen. Nothing secret travels
	// here — these are the same values Zapier sent us.
	const consent = new URL('/settings/zapier/authorize', url.origin);
	for (const key of ['client_id', 'redirect_uri', 'state']) {
		const value = url.searchParams.get(key);
		if (value) consent.searchParams.set(key, value);
	}
	for (const s of scopes.length ? scopes : ['read']) consent.searchParams.append('scope', s);
	consent.searchParams.set('client_name', client.display_name || 'Zapier');

	throw redirect(302, consent.toString());
};