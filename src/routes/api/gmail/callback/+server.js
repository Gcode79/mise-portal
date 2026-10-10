// GET /api/gmail/callback
// Google redirects here with ?code&state. Verifies the state nonce, exchanges
// the code, and writes tokens to gmail_connections via the admin client.
//
// The only place a Gmail refresh token enters the system. Never echoed into a
// URL, a log line, or a response body.
import { redirect, error } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_GMAIL_SEND } from '$lib/features.js';
import { exchangeCode, fetchAccountEmail, saveTokens, GMAIL_TABLE } from '$lib/googleDrive.js';

const STATE_COOKIE = 'gmail_oauth_state';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals, cookies, url }) => {
	const failTo = (/** @type {string} */ msg) => redirect(302, `/settings#gmail?error=${encodeURIComponent(msg)}`);

	const expected = cookies.get(STATE_COOKIE);
	cookies.delete(STATE_COOKIE, { path: '/' });

	if (!locals.user) throw error(401, 'Not signed in.');
	if (!(await isFeatureEnabled(FLAG_GMAIL_SEND))) {
		throw error(404, 'Gmail sending is not available.');
	}

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Gmail sending is for studio accounts.');

	if (url.searchParams.get('error')) {
		throw failTo('Gmail access was not granted.');
	}

	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	if (!code || !state) throw failTo('Google did not return an authorization code.');
	if (!expected || state !== expected) {
		throw failTo('Sign-in state did not match. Please try connecting again.');
	}

	const { env } = serverEnv();
	const clientId = env.GOOGLE_CLIENT_ID;
	const clientSecret = env.GOOGLE_CLIENT_SECRET;
	if (!clientId || !clientSecret) {
		throw failTo('Google is not configured on this deployment.');
	}

	try {
		const tokens = await exchangeCode(
			{ clientId, clientSecret, redirectUri: `${url.origin}/api/gmail/callback` },
			code
		);
		const identity = await fetchAccountEmail(tokens.access_token);
		if (!identity.email) throw new Error('no account email returned');
		await saveTokens(getAdminClient(), locals.user.id, tokens, identity, GMAIL_TABLE);
	} catch (e) {
		console.error('gmail oauth callback failed:', /** @type {any} */ (e)?.message);
		throw failTo('Could not finish connecting Gmail. Please try again.');
	}

	throw redirect(302, '/settings#gmail?connected=1');
};