// GET /api/gmail/connect
// Starts Google's consent flow for gmail.send. Mirrors /api/drive/connect —
// same Google Cloud project, same CSRF state cookie pattern, different scopes
// and redirect path.
//
// Scopes are send-only. The studio's mailbox content is never readable here.
import { redirect, error } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_GMAIL_SEND } from '$lib/features.js';
import { buildConsentUrl, getConnection, GMAIL_SCOPES, GMAIL_TABLE } from '$lib/googleDrive.js';

const STATE_COOKIE = 'gmail_oauth_state';
const STATE_TTL_SECONDS = 600;

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals, cookies, url }) => {
	if (!(await isFeatureEnabled(FLAG_GMAIL_SEND))) {
		throw error(404, 'Gmail sending is not available.');
	}
	if (!locals.user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Gmail sending is for studio accounts.');

	const { env } = serverEnv();
	const clientId = env.GOOGLE_CLIENT_ID;
	if (!clientId) throw error(503, 'Google is not configured on this deployment.');

	const existing = await getConnection(getAdminClient(), locals.user.id, GMAIL_TABLE);
	if (existing) throw redirect(302, '/settings#gmail?already=connected');

	const state = crypto.randomUUID();
	cookies.set(STATE_COOKIE, state, {
		path: '/',
		maxAge: STATE_TTL_SECONDS,
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:'
	});

	// Must match an Authorized redirect URI in Google Cloud exactly.
	const redirectUri = `${url.origin}/api/gmail/callback`;
	throw redirect(302, buildConsentUrl(clientId, redirectUri, state, GMAIL_SCOPES));
};