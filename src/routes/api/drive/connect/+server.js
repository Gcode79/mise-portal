// GET /api/drive/connect
// Starts the Google consent flow. Requires a signed-in studio account and the
// drive_import flag. Issues a state nonce into an httpOnly cookie, then 302s
// to Google. No token material is produced or handled here.
import { redirect, error } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient, } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_DRIVE_IMPORT } from '$lib/features.js';
import { buildConsentUrl, getConnection } from '$lib/googleDrive.js';

const STATE_COOKIE = 'drive_oauth_state';
const STATE_TTL_SECONDS = 600;

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals, cookies, url }) => {
	if (!(await isFeatureEnabled(FLAG_DRIVE_IMPORT))) {
		throw error(404, 'Drive import is not available.');
	}
	if (!locals.user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Drive import is for studio accounts.');

	const { env } = serverEnv();
	const clientId = env.GOOGLE_CLIENT_ID;
	if (!clientId) throw error(503, 'Google Drive is not configured on this deployment.');

	const existing = await getConnection(getAdminClient(), locals.user.id);
	if (existing) throw redirect(302, '/settings#drive?already=connected');

	const state = crypto.randomUUID();
	cookies.set(STATE_COOKIE, state, {
		path: '/',
		maxAge: STATE_TTL_SECONDS,
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:'
	});

	// Must match the Authorized redirect URI in Google Cloud exactly.
	const redirectUri = `${url.origin}/api/drive/callback`;
	throw redirect(302, buildConsentUrl(clientId, redirectUri, state));
};