// Consent screen for the Zapier OAuth2 flow.
//
// GET  -> render what is being granted (from the URL Zapier supplied).
// POST -> grant: mint the code, then redirect back to Zapier.
//
// The grant lives behind this POST rather than in /api/zapier/authorize so that
// connecting requires a deliberate click, not a followed link.
import { error, fail, redirect } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_ZAPIER_API } from '$lib/features.js';
import { issueConnection, ZAPIER_SCOPES, isRedirectUriAllowed } from '$lib/zapier.js';

const SCOPE_COPY = {
	read: 'See your projects, invoices, and vault activity.',
	write: 'Create projects and invoices on your behalf.'
};

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals, url }) => {
	if (!(await isFeatureEnabled(FLAG_ZAPIER_API))) {
		throw error(404, 'The Zapier integration is not available.');
	}
	if (!locals.user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Zapier is for studio accounts.');

	const clientId = url.searchParams.get('client_id') ?? '';
	const redirectUri = url.searchParams.get('redirect_uri') ?? '';
	if (!clientId || !redirectUri) throw error(400, 'Incomplete Zapier authorization request.');

	// Re-check the allowlist here too: the screen must not be usable to grant a
	// client that was deactivated between the redirect and the click.
	const { data: client } = await getAdminClient()
		.from('zapier_clients')
		.select('client_id, display_name')
		.eq('client_id', clientId)
		.eq('active', true)
		.maybeSingle();
	if (!client) throw error(400, 'Unknown Zapier client_id.');

	const requested = url.searchParams.getAll('scope').filter((s) => ZAPIER_SCOPES.includes(s));

	return {
		clientName: client.display_name || 'Zapier',
		scopes: requested.length ? requested : ['read'],
		studioEmail: locals.user.email ?? '',
		// Echoed back through the form so the POST can complete the handshake.
		// None of these are secrets (Zapier supplied them), and the POST
		// re-validates client_id against the allowlist before granting.
		clientId,
		redirectUri,
		state: url.searchParams.get('state') ?? ''
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	approve: async ({ request, locals, url }) => {
		if (!(await isFeatureEnabled(FLAG_ZAPIER_API))) throw error(404, 'Not available.');
		if (!locals.user) throw error(401, 'Not signed in.');

		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Zapier is for studio accounts.');

		const form = await request.formData();
		const clientId = String(form.get('client_id') || url.searchParams.get('client_id') || '');
		const redirectUri = String(form.get('redirect_uri') || url.searchParams.get('redirect_uri') || '');
		if (!clientId || !redirectUri) {
			return fail(400, { error: 'Incomplete authorization request.' });
		}

		const { data: client } = await getAdminClient()
			.from('zapier_clients')
			.select('client_id, redirect_uris')
			.eq('client_id', clientId)
			.eq('active', true)
			.maybeSingle();
		if (!client) return fail(400, { error: 'Unknown Zapier client_id.' });
		if (!isRedirectUriAllowed(client.redirect_uris, redirectUri)) {
			return fail(400, { error: 'Unregistered redirect_uri.' });
		}

		const requested = String(form.get('scopes') || '')
			.split(/\s+/)
			.filter((s) => ZAPIER_SCOPES.includes(s));
		const scopes = requested.length ? requested : ['read'];

		let code;
		try {
			({ code } = await issueConnection({
				admin: getAdminClient(),
				agencyId: locals.user.id,
				clientId,
				redirectUri,
				scopes: scopes.join(' '),
				studioEmail: locals.user.email ?? null
			}));
		} catch (e) {
			console.error('zapier consent failed:', /** @type {any} */ (e)?.message);
			return fail(500, { error: 'Could not connect Zapier. Please try again.' });
		}

		const back = new URL(redirectUri);
		back.searchParams.set('code', code);
		const state = String(form.get('state') || url.searchParams.get('state') || '');
		if (state) back.searchParams.set('state', state);
		throw redirect(302, back.toString());
	},

	decline: async ({ url }) => {
		// Standard OAuth2 denial: hand the error back to Zapier, not to us.
		const redirectUri = url.searchParams.get('redirect_uri');
		if (!redirectUri) throw redirect(302, '/settings');
		const back = new URL(redirectUri);
		back.searchParams.set('error', 'access_denied');
		const state = url.searchParams.get('state');
		if (state) back.searchParams.set('state', state);
		throw redirect(302, back.toString());
	}
};