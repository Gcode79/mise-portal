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

	// Single-use: read, verify, and mark used in one go so a replayed code
	// cannot mint a second token.
	const { data: row, error } = await admin
		.from('zapier_oauth_codes')
		.select('id, agency_id, client_id, scopes, expires_at, used_at')
		.eq('code_hash', await hashValue(code))
		.maybeSingle();

	if (error) return oauthError('server_error', 500);
	if (!row) return oauthError('invalid_grant', 400);
	if (row.used_at) return oauthError('invalid_grant', 400);
	if (row.client_id !== clientId) return oauthError('invalid_grant', 400);
	if (new Date(row.expires_at).getTime() < Date.now()) {
		return oauthError('invalid_grant', 400);
	}

	const { error: useErr } = await admin
		.from('zapier_oauth_codes')
		.update({ used_at: new Date().toISOString() })
		.eq('id', row.id);
	if (useErr) return oauthError('server_error', 500);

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