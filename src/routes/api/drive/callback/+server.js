// GET /api/drive/callback
// Google redirects here with ?code&state. Verifies the state nonce, exchanges
// the code, and writes tokens to drive_connections via the admin client.
//
// This is the ONLY place a refresh token enters the system. It is never echoed
// into a URL, a log line, or a response body.
import { redirect, error } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_DRIVE_IMPORT } from '$lib/features.js';
import { exchangeCode, fetchAccountEmail, saveTokens } from '$lib/googleDrive.js';

const STATE_COOKIE = 'drive_oauth_state';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals, cookies, url }) => {
	const failTo = (/** @type {string} */ msg) => redirect(302, `/settings#drive?error=${encodeURIComponent(msg)}`);

	// Consume the nonce first, whatever happens next — a one-shot cookie.
	const expected = cookies.get(STATE_COOKIE);
	cookies.delete(STATE_COOKIE, { path: '/' });

	if (!locals.user) throw error(401, 'Not signed in.');
	if (!(await isFeatureEnabled(FLAG_DRIVE_IMPORT))) {
		throw error(404, 'Drive import is not available.');
	}

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Drive import is for studio accounts.');

	// Google reports user-denied consent as ?error=access_denied.
	if (url.searchParams.get('error')) {
		throw failTo('Google Drive access was not granted.');
	}

	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	if (!code || !state) throw failTo('Google did not return an authorization code.');
	if (!expected || state !== expected) {
		// CSRF guard: a state that does not match the cookie is not ours.
		throw failTo('Sign-in state did not match. Please try connecting again.');
	}

	const { env } = serverEnv();
	const clientId = env.GOOGLE_CLIENT_ID;
	const clientSecret = env.GOOGLE_CLIENT_SECRET;
	if (!clientId || !clientSecret) {
		throw failTo('Google Drive is not configured on this deployment.');
	}

	try {
		const tokens = await exchangeCode(
			{ clientId, clientSecret, redirectUri: `${url.origin}/api/drive/callback` },
			code
		);
		const identity = await fetchAccountEmail(tokens.access_token);
		await saveTokens(getAdminClient(), locals.user.id, tokens, identity);
	} catch (e) {
		console.error('drive oauth callback failed:', /** @type {any} */ (e)?.message);
		throw failTo('Could not finish connecting Google Drive. Please try again.');
	}

	throw redirect(302, '/settings#drive?connected=1');
};