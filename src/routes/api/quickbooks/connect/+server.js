// GET /api/quickbooks/connect
// Starts the Intuit OAuth2 consent flow for QuickBooks Online accounting.
// Mirrors the Drive/Gmail connect shape: signed-in studio, flag gate, one-shot
// CSRF state cookie, 302 to the provider.
import { redirect, error } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_QUICKBOOKS_SYNC } from '$lib/features.js';
import { buildIntuitAuthUrl, getQboConnection } from '$lib/quickbooks.js';

const STATE_COOKIE = 'qbo_oauth_state';
const STATE_TTL_SECONDS = 600;

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals, cookies, url }) => {
	if (!(await isFeatureEnabled(FLAG_QUICKBOOKS_SYNC))) {
		throw error(404, 'QuickBooks sync is not available.');
	}
	if (!locals.user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'QuickBooks sync is for studio accounts.');

	const { env } = serverEnv();
	if (!env.INTUIT_CLIENT_ID) throw error(503, 'QuickBooks is not configured on this deployment.');

	const existing = await getQboConnection(getAdminClient(), locals.user.id);
	if (existing) throw redirect(302, '/settings#quickbooks?already=connected');

	const state = crypto.randomUUID();
	cookies.set(STATE_COOKIE, state, {
		path: '/',
		maxAge: STATE_TTL_SECONDS,
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:'
	});

	// Must match a Redirect URI in the Intuit Developer portal exactly.
	const redirectUri = `${url.origin}/api/quickbooks/callback`;
	throw redirect(302, buildIntuitAuthUrl(env.INTUIT_CLIENT_ID, redirectUri, state));
};