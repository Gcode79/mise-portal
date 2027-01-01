import { errorText } from './log.js';
// src/lib/quickbooks.js
// QuickBooks Online (Intuit) — SERVER ONLY.
//
// Intentionally NOT shared with googleDrive.js: Intuit is a different vendor
// with a different auth model (HTTP Basic, not client_secret_post), a different
// token endpoint, and a company-scoped ("realm") API. Folding it into the
// Google module would mean a switch statement on every call.
//
// Two hosts matter and mixing them up posts to the wrong books:
//   production  -> quickbooks.api.intuit.com
//   sandbox     -> sandbox-quickbooks.api.intuit.com
// The environment is stored on the connection row, not read from a flag.

const AUTH_BASE = 'https://appcenter.intuit.com/connect/oauth2';
const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const REVOKE_URL = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';

/** Least privilege: accounting read+write only. No payments, no payroll. */
export const QBO_SCOPES = ['com.intuit.quickbooks.accounting'];

/**
 * QBO pins a minor version. 75 is the API level this client targets; bumping it
 * means re-testing the mapping, so it is a named constant, not a magic number.
 */
export const QBO_MINOR_VERSION = 75;

/** @type {Record<string, string>} */
const QBO_HOSTS = {
	sandbox: 'https://sandbox-quickbooks.api.intuit.com',
	production: 'https://quickbooks.api.intuit.com'
};

/** @param {string} env @returns {string} unknown envs fall back to sandbox */
export function qboBase(env) {
	return QBO_HOSTS[env] ?? QBO_HOSTS.sandbox;
}

/**
 * Intuit requires HTTP Basic auth with base64(clientId:clientSecret) for BOTH
 * the token exchange and the refresh — not form-posted credentials like Google.
 * @param {string} clientId @param {string} clientSecret
 */
function basicAuth(clientId, clientSecret) {
	return `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
}

/**
 * Build the Intuit consent URL.
 * @param {string} clientId @param {string} redirectUri @param {string} state
 * @returns {string}
 */
export function buildIntuitAuthUrl(clientId, redirectUri, state) {
	const params = new URLSearchParams({
		client_id: clientId,
		response_type: 'code',
		scope: QBO_SCOPES.join(' '),
		redirect_uri: redirectUri,
		state
	});
	return `${AUTH_BASE}?${params}`;
}

/**
 * Exchange an auth code for tokens.
 * @param {{clientId: string, clientSecret: string, redirectUri: string}} cfg @param {string} code
 */
export async function exchangeIntuitCode(cfg, code) {
	const res = await fetch(TOKEN_URL, {
		method: 'POST',
		headers: {
			Authorization: basicAuth(cfg.clientId, cfg.clientSecret),
			'Content-Type': 'application/x-www-form-urlencoded',
			Accept: 'application/json'
		},
		body: new URLSearchParams({
			grant_type: 'authorization_code',
			code,
			redirect_uri: cfg.redirectUri
		})
	});
	if (!res.ok) throw new Error(`intuit token exchange failed: ${res.status} ${await res.text()}`);
	const body = await res.json();
	return {
		access_token: body.access_token,
		refresh_token: body.refresh_token,
		expires_in: body.expires_in,
		scope: body.scope,
		// Intuit returns the company id as `realmId` at the top level of the
		// token response. It is required for every subsequent QBO call.
		realm_id: body.realmId ?? body.realm_id ?? null
	};
}

/**
 * Refresh tokens. Returns a NEW refresh token on some Intuit responses — the
 * caller must persist it or the studio is locked out.
 * @param {{clientId: string, clientSecret: string}} cfg @param {string} refreshToken
 */
async function refreshIntuitTokens(cfg, refreshToken) {
	const res = await fetch(TOKEN_URL, {
		method: 'POST',
		headers: {
			Authorization: basicAuth(cfg.clientId, cfg.clientSecret),
			'Content-Type': 'application/x-www-form-urlencoded',
			Accept: 'application/json'
		},
		body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken })
	});
	if (!res.ok) throw new Error(`intuit token refresh failed: ${res.status} ${await res.text()}`);
	const body = await res.json();
	return {
		access_token: body.access_token,
		// Fall back to the current one when Intuit omits it.
		refresh_token: body.refresh_token || refreshToken,
		expires_in: body.expires_in
	};
}

/** @param {{clientId: string, clientSecret: string}} cfg @param {string} token */
export async function revokeIntuitTokens(cfg, token) {
	const res = await fetch(REVOKE_URL, {
		method: 'POST',
		headers: {
			Authorization: basicAuth(cfg.clientId, cfg.clientSecret),
			'Content-Type': 'application/json',
			Accept: 'application/json'
		},
		body: JSON.stringify({ token })
	});
	// Best-effort. Local tokens are cleared regardless.
	if (!res.ok) console.error('intuit revoke returned', res.status);
}

/** @param {any} admin @param {string} userId */
export async function getQboConnection(admin, userId) {
	const { data, error } = await admin
		.from('quickbooks_connections')
		.select('id, user_id, realm_id, company_name, token_expires_at, scope, environment, connected_at')
		.eq('user_id', userId)
		.maybeSingle();
	if (error) { console.error('quickbooks connection lookup failed:', errorText(error)); throw new Error('quickbooks connection lookup failed.'); }
	return data ?? null;
}

/**
 * @param {any} admin @param {string} userId @param {any} tokens @param {string} realmId
 * @param {{companyName?: string|null, environment?: string}} [meta]
 */
export async function saveQboTokens(admin, userId, tokens, realmId, meta = {}) {
	if (!realmId) throw new Error('Intuit did not return a company id (realm id).');
	const { data: existing } = await admin
		.from('quickbooks_connections')
		.select('refresh_token')
		.eq('user_id', userId)
		.maybeSingle();
	const refreshToken = tokens.refresh_token || existing?.refresh_token;
	if (!refreshToken) throw new Error('Intuit did not return a refresh token.');

	const { error } = await admin
		.from('quickbooks_connections')
		.upsert(
			{
				user_id: userId,
				realm_id: realmId,
				company_name: meta.companyName ?? null,
				access_token: tokens.access_token,
				refresh_token: refreshToken,
				token_expires_at: tokens.expires_in
					? new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString()
					: null,
				scope: tokens.scope ?? null,
				environment: meta.environment ?? 'sandbox',
				updated_at: new Date().toISOString()
			},
			{ onConflict: 'user_id' }
		);
	if (error) { console.error('could not store QuickBooks tokens:', errorText(error)); throw new Error('could not store QuickBooks tokens.'); }
}

const SKEW_MS = 60_000;

/**
 * Return a usable access token, refreshing when expired or near expiry.
 * @param {any} admin @param {string} userId @param {{clientId: string, clientSecret: string}} cfg
 * @returns {Promise<string>}
 */
export async function ensureQboAccessToken(admin, userId, cfg) {
	const { data, error } = await admin
		.from('quickbooks_connections')
		.select('access_token, refresh_token, token_expires_at')
		.eq('user_id', userId)
		.maybeSingle();
	if (error) { console.error('quickbooks connection lookup failed:', errorText(error)); throw new Error('quickbooks connection lookup failed.'); }
	if (!data) throw new Error('NOT_CONNECTED');

	const expiry = data.token_expires_at ? Date.parse(data.token_expires_at) : 0;
	if (data.access_token && (!expiry || expiry - Date.now() > SKEW_MS)) return data.access_token;

	const tokens = await refreshIntuitTokens(cfg, data.refresh_token);
	await admin
		.from('quickbooks_connections')
		.update({
			access_token: tokens.access_token,
			refresh_token: tokens.refresh_token,
			token_expires_at: tokens.expires_in
				? new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString()
				: null,
			updated_at: new Date().toISOString()
		})
		.eq('user_id', userId);
	return tokens.access_token;
}

/**
 * Read the connected company so /settings can show which books are linked.
 * @param {string} accessToken @param {string} realmId @param {string} environment
 */
export async function fetchCompanyInfo(accessToken, realmId, environment) {
	const url =
		`${qboBase(environment)}/v3/company/${realmId}/companyinfo/${realmId}` +
		`?minorversion=${QBO_MINOR_VERSION}`;
	const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } });
	if (!res.ok) throw new Error(`companyinfo failed: ${res.status} ${await res.text()}`);
	const body = await res.json();
	return body?.CompanyInfo?.CompanyName ?? null;
}

/**
 * Generic QBO request helper.
 * @param {string} accessToken @param {string} environment @param {string} realmId
 * @param {string} path e.g. '/invoice' or '/query'
 * @param {{method?: string, body?: any, query?: string}} [opts]
 */
export async function qboRequest(accessToken, environment, realmId, path, opts = {}) {
	const base = `${qboBase(environment)}/v3/company/${realmId}${path}`;
	const url = opts.query
		? `${base}?query=${encodeURIComponent(opts.query)}&minorversion=${QBO_MINOR_VERSION}`
		: `${base}?minorversion=${QBO_MINOR_VERSION}`;
	const res = await fetch(url, {
		method: opts.method ?? (opts.body ? 'POST' : 'GET'),
		headers: {
			Authorization: `Bearer ${accessToken}`,
			Accept: 'application/json',
			...(opts.body ? { 'Content-Type': 'application/json' } : {})
		},
		...(opts.body ? { body: JSON.stringify(opts.body) } : {})
	});
	const text = await res.text();
	let parsed = null;
	try {
		parsed = text ? JSON.parse(text) : null;
	} catch {
		// Non-JSON error body — surfaced via status below.
	}
	if (!res.ok) {
		const fault = parsed?.Fault?.Error?.[0];
		throw new Error(
			`QBO ${path} failed (${res.status})${fault ? `: ${fault.Message}` : `: ${text.slice(0, 200)}`}`
		);
	}
	return parsed;
}