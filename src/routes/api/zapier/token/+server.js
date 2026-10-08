// POST /api/zapier/token
// OAuth2 TOKEN endpoint. Zapier calls this with the authorization code it got
// back from the consent screen, and receives the bearer token it will send as
// `Authorization: Bearer ...` on every subsequent API call.
//
// The raw code is hashed and matched; only the hash was ever stored.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_ZAPIER_API } from '$lib/features.js';
import { hashValue, randomToken } from '$lib/zapier.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ request }) => {
	const oauthError = (/** @type {string} */ error, /** @type {number} */ status) =>
		new Response(JSON.stringify({ error }), {
			status,
			headers: { 'Content-Type': 'application/json' }
		});

	if (!(await isFeatureEnabled(FLAG_ZAPIER_API))) {
		return oauthError('zapier_api_disabled', 404);
	}

	// Zapier may send the grant as JSON or as form-encoded.
	/** @type {any} */
	let params = {};
	const contentType = request.headers.get('content-type') || '';
	if (contentType.includes('application/json')) {
		params = await request.json().catch(() => ({}));
	} else {
		const form = await request.formData();
		for (const [k, v] of form.entries()) params[k] = String(v);
	}

	if (params.grant_type !== 'authorization_code') {
		return oauthError('unsupported_grant_type', 400);
	}
	const code = String(params.code || '');
	const clientId = String(params.client_id || '');
	if (!code || !clientId) return oauthError('invalid_request', 400);

	const admin = getAdminClient();

	// Single-use: atomically mark used and return the row in one statement, so
	// concurrent redemptions cannot both succeed. code_hash is the primary key.
	const codeHash = await hashValue(code);
	const { data: row, error } = await admin
		.from('zapier_oauth_codes')
		.update({ used_at: new Date().toISOString() })
		.eq('code_hash', codeHash)
		.is('used_at', null)
		.select('agency_id, client_id, redirect_uri, scopes, expires_at')
		.maybeSingle();

	if (error) return oauthError('server_error', 500);
	if (!row) return oauthError('invalid_grant', 400);
	// Row was atomically marked used above: if used_at was already set, the
	// .is('used_at', null) filter excludes it and we land here.
	if (row.client_id !== clientId) return oauthError('invalid_grant', 400);
	// Bind redemption to the redirect URI authorized at consent time.
	const presentedRedirect = String(params.redirect_uri || '');
	if (presentedRedirect && presentedRedirect !== row.redirect_uri) {
		return oauthError('invalid_grant', 400);
	}
	if (new Date(row.expires_at).getTime() < Date.now()) {
		return oauthError('invalid_grant', 400);
	}

	// Rotate the bearer token on every exchange, so a leaked old token stops
	// working the moment the studio reconnects.
	const token = randomToken();
	const { error: upErr } = await admin
		.from('zapier_connections')
		.update({ token_hash: await hashValue(token), last_used_at: null, revoked_at: null })
		.eq('agency_id', row.agency_id);
	if (upErr) return oauthError('server_error', 500);

	// Zapier expects an OAuth-shaped token response.
	return json(
		{
			access_token: token,
			token_type: 'bearer',
			scope: row.scopes
		},
		{ headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache' } }
	);
};