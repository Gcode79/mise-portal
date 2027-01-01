// src/lib/zapier.js
// Zapier integration helpers — SERVER ONLY.
//
// DIRECTION OF TRUST, which is the opposite of the Google/Intuit
// integrations: Zapier is the OAuth CLIENT, Mise is the authorization server.
// The studio authorizes Zapier; Zapier then holds a bearer token that calls our
// API. There is no outbound token exchange — nothing here talks to Zapier at
// request time, because triggers are polled by Zapier, not pushed to it.
//
// Raw bearer tokens and authorization codes are NEVER stored. We keep only a
// SHA-256 hash; Zapier holds the plaintext. A database leak therefore cannot be
// replayed against the API.
import { isFeatureEnabled, FLAG_ZAPIER_API } from './features.js';
import { errorText } from './log.js';

export const ZAPIER_SCOPES = ['read', 'write'];

/** Authorization codes are single-use and short-lived. */
export const AUTH_CODE_TTL_SECONDS = 300;

/**
 * Validate a redirect URI against the client's registered list.
 * Exact string match — no prefix/subdomain tricks.
 * @param {string[]} registered
 * @param {string} presented
 * @returns {boolean}
 */
export function isRedirectUriAllowed(registered, presented) {
	if (!presented || !Array.isArray(registered)) return false;
	return registered.includes(presented);
}

/**
 * SHA-256 hex digest. Used for both bearer tokens and auth codes so neither
 * plaintext ever reaches the database.
 * @param {string} value @returns {Promise<string>}
 */
export async function hashValue(value) {
	const bytes = new TextEncoder().encode(String(value));
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

/** @returns {string} a fresh 256-bit opaque token */
export function randomToken() {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return Array.from(bytes)
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

/**
 * Extract a bearer token from the Authorization header.
 * @param {Request} request
 * @returns {string|null}
 */
export function bearerFrom(request) {
	const header = request.headers.get('authorization') || request.headers.get('Authorization');
	if (!header) return null;
	const match = /^Bearer\s+(.+)$/i.exec(header.trim());
	return match ? match[1].trim() : null;
}

/**
 * Resolve a bearer token to its studio.
 *
 * @param {Request} request
 * @returns {Promise<{agencyId: string, scopes: string, studioEmail: string|null}|{error: string}>}
 */
export async function authenticateZapier(request) {
	if (!(await isFeatureEnabled(FLAG_ZAPIER_API))) return { error: 'Zapier API is not enabled.' };

	const token = bearerFrom(request);
	if (!token) return { error: 'Missing bearer token.' };

	const { getAdminClient } = await import('./supabaseAdmin.js');
	const admin = getAdminClient();

	const { data, error } = await admin
		.from('zapier_connections')
		.select('agency_id, scopes, studio_email, revoked_at')
		.eq('token_hash', await hashValue(token))
		.maybeSingle();

	if (error) return { error: 'Token lookup failed.' };
	if (!data) return { error: 'Invalid token.' };
	if (data.revoked_at) return { error: 'This connection has been revoked.' };

	const { data: owner, error: ownerError } = await admin.from('users')
		.select('role, deleted_at').eq('id', data.agency_id).maybeSingle();
	if (ownerError || !owner || owner.deleted_at || !['agency', 'admin'].includes(owner.role)) {
		return { error: 'This studio account is unavailable.' };
	}

	// Best-effort last-seen stamp; failures do not reject an authenticated call.
	await admin
		.from('zapier_connections')
		.update({ last_used_at: new Date().toISOString() })
		.eq('agency_id', data.agency_id)
		.then(() => {}, () => {});

	return { agencyId: data.agency_id, scopes: data.scopes, studioEmail: data.studio_email };
}

/**
 * Composite polling cursor. project_activities.id is a random uuid, so ordering
 * by created_at alone would drop rows sharing a timestamp — the cursor is the
 * (created_at, id) tuple instead.
 *
 * @param {string|null|undefined} iso @param {string|null|undefined} id
 * @returns {string} opaque cursor, '' when absent
 */
export function encodeCursor(iso, id) {
	if (!iso || !id) return '';
	return `${iso}|${id}`;
}

/**
 * Inverse of encodeCursor. Returns null for a missing/garbled cursor, meaning
 * "start from the beginning".
 * @param {string|null|undefined} cursor
 * @returns {{iso: string, id: string}|null}
 */
export function decodeCursor(cursor) {
	if (!cursor || typeof cursor !== 'string') return null;
	const idx = cursor.indexOf('|');
	if (idx <= 0) return null;
	const iso = cursor.slice(0, idx);
	const id = cursor.slice(idx + 1);
	if (!iso || !id || Number.isNaN(Date.parse(iso))) return null;
	return { iso, id };
}

/**
 * Emit Zapier's standard envelope: a list of new items plus the cursor to use
 * on the next poll. Zapier reads `id` for dedupe across polls.
 *
 * @param {any[]} rows @param {(row: any) => any} shape
 * @param {{iso: string, id: string}|null} last
 */
export function zapierResult(rows, shape, last) {
	return {
		data: rows.map(shape),
	 cursor: last ? encodeCursor(last.iso, last.id) : '',
	 hasMore: rows.length > 0
	};
}

/**
 * Mint a token + code, hash them, and persist only hashes.
 * @param {{admin: any, agencyId: string, clientId: string, redirectUri: string, scopes: string, studioEmail?: string|null}} args
 */
export async function issueConnection({ admin, agencyId, clientId, redirectUri, scopes, studioEmail }) {
	const code = randomToken();
	const token = randomToken();

	const { error: codeErr } = await admin.from('zapier_oauth_codes').insert({
		code_hash: await hashValue(code),
		agency_id: agencyId,
		client_id: clientId,
		redirect_uri: redirectUri,
		scopes,
		expires_at: new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000).toISOString()
	});
	if (codeErr) { console.error('could not store authorization code:', errorText(codeErr)); throw new Error('could not store authorization code.'); }

	const { error: connErr } = await admin.from('zapier_connections').upsert(
		{
			agency_id: agencyId,
			client_id: clientId,
			token_hash: await hashValue(token),
			scopes,
			studio_email: studioEmail ?? null,
			// Reconnecting replaces the old credential.
			revoked_at: null,
			last_used_at: null
		},
		{ onConflict: 'agency_id' }
	);
	if (connErr) { console.error('could not store connection:', errorText(connErr)); throw new Error('could not store connection.'); }

	return { code, token };
}