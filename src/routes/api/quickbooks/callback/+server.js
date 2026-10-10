// GET /api/quickbooks/callback
// Intuit redirects here with ?code&state&realmId. Verifies the state nonce,
// exchanges the code, and stores tokens + the company (realm) id.
//
// The only place a QuickBooks refresh token enters the system. Never echoed
// into a URL, a log line, or a response body.
import { redirect, error } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_QUICKBOOKS_SYNC } from '$lib/features.js';
import {
	exchangeIntuitCode,
	saveQboTokens,
	ensureQboAccessToken,
	fetchCompanyInfo
} from '$lib/quickbooks.js';

const STATE_COOKIE = 'qbo_oauth_state';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals, cookies, url }) => {
	const failTo = (/** @type {string} */ msg) => redirect(302, `/settings#quickbooks?error=${encodeURIComponent(msg)}`);

	const expected = cookies.get(STATE_COOKIE);
	cookies.delete(STATE_COOKIE, { path: '/' });

	if (!locals.user) throw error(401, 'Not signed in.');
	if (!(await isFeatureEnabled(FLAG_QUICKBOOKS_SYNC))) {
		throw error(404, 'QuickBooks sync is not available.');
	}

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'QuickBooks sync is for studio accounts.');

	if (url.searchParams.get('error')) throw failTo('QuickBooks access was not granted.');

	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	if (!code || !state) throw failTo('Intuit did not return an authorization code.');
	if (!expected || state !== expected) {
		throw failTo('Sign-in state did not match. Please try connecting again.');
	}

	const { env } = serverEnv();
	const clientId = env.INTUIT_CLIENT_ID;
	const clientSecret = env.INTUIT_CLIENT_SECRET;
	if (!clientId || !clientSecret) throw failTo('QuickBooks is not configured on this deployment.');

	// Intuit also returns realmId on the callback; the token response has it
	// too. Prefer the token response, fall back to the query param.
	const realmFromQuery = url.searchParams.get('realmId');

	try {
		const tokens = await exchangeIntuitCode(
			{ clientId, clientSecret, redirectUri: `${url.origin}/api/quickbooks/callback` },
			code
		);
		const realmId = tokens.realm_id || realmFromQuery;
		const admin = getAdminClient();

		// Sandbox until the studio is deliberately moved to production books —
		// posting test invoices into real books is not a recoverable mistake.
		await saveQboTokens(admin, locals.user.id, tokens, realmId, {
			environment: 'sandbox'
		});

		// Best-effort: show a friendly company name in settings if we can.
		try {
			const accessToken = await ensureQboAccessToken(admin, locals.user.id, { clientId, clientSecret });
			const companyName = await fetchCompanyInfo(accessToken, realmId, 'sandbox');
			if (companyName) {
				await admin.from('quickbooks_connections').update({ company_name: companyName }).eq('user_id', locals.user.id);
			}
		} catch (e) {
			console.error('quickbooks companyinfo lookup failed:', /** @type {any} */ (e)?.message);
		}
	} catch (e) {
		console.error('quickbooks oauth callback failed:', /** @type {any} */ (e)?.message);
		throw failTo('Could not finish connecting QuickBooks. Please try again.');
	}

	throw redirect(302, '/settings#quickbooks?connected=1');
};