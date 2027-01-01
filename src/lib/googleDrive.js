import { errorText } from './log.js';
// src/lib/googleDrive.js
// Google helpers — SERVER ONLY. Every token read/write and every Google API
// call lives here or in a +server.js route. Nothing in this module may be
// imported by client-side code: it exchanges and stores bearer tokens that are
// equivalent to the studio's entire Drive.
//
// NOTE ON THE FILENAME: this file is really "Google OAuth primitives" — it
// is now shared by the Drive AND Gmail integrations (the Gmail MIME/send half
// lives in gmail.js). Renaming it to googleOAuth.js touches the deployed Drive
// path, so it is deferred rather than bundled into a new feature.

const AUTH_BASE = 'https://oauth2.googleapis.com/token';
const AUTH_REVOKE = 'https://oauth2.googleapis.com/revoke';
const USERINFO = 'https://www.googleapis.com/oauth2/v2/userinfo';
const DRIVE_FILES = 'https://www.googleapis.com/drive/v3/files';

/** Table holding this user's Drive tokens. */
const DRIVE_TABLE = 'drive_connections';
/** Table holding this user's Gmail tokens. */
export const GMAIL_TABLE = 'gmail_connections';

// Least privilege for Drive: we only ever read and download. drive.readonly
// cannot write, delete, or share anything in the studio's Drive.
export const DRIVE_SCOPES = [
	'https://www.googleapis.com/auth/drive.readonly',
	'https://www.googleapis.com/auth/userinfo.email'
];

// Least privilege for Gmail: SEND ONLY. This cannot read, search, modify, or
// delete anything in the studio's mailbox — it can only send as them.
// userinfo.email just returns the profile address so /settings can display it;
// it grants no mailbox access.
export const GMAIL_SCOPES = [
	'https://www.googleapis.com/auth/gmail.send',
	'https://www.googleapis.com/auth/userinfo.email'
];

// Native Google editor types have no binary representation to download — they
// must be exported, and Drive caps export at 10 MB per file. We refuse them
// explicitly instead of silently skipping, so the studio is never told an
// import "worked" when nothing landed.
export const NATIVE_GOOGLE_TYPES = [
	'application/vnd.google-apps.document',
	'application/vnd.google-apps.spreadsheet',
	'application/vnd.google-apps.presentation',
	'application/vnd.google-apps.drawing',
	'application/vnd.google-apps.form',
	'application/vnd.google-apps.script'
];

/**
 * Worker memory is capped (~128 MB). Downloading a multi-GB Drive file into
 * the isolate to re-upload it would OOM the request. Files over this are
 * reported as skipped with a reason rather than attempted.
 *
 * Upgrade path if studios need bigger imports: Supabase TUS resumable upload
 * driven from the client, which streams in chunks instead of buffering.
 */
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024;

/** Refresh this many ms before real expiry so an in-flight import never 401s. */
const EXPIRY_SKEW_MS = 60_000;

/**
 * Build the Google consent URL.
 * @param {string} clientId
 * @param {string} redirectUri must match Google Cloud console character-for-character
 * @param {string} state anti-CSRF nonce, echoed back on the callback
 * @param {string[]} [scopes] defaults to the Drive read-only set
 * @returns {string}
 */
export function buildConsentUrl(clientId, redirectUri, state, scopes = DRIVE_SCOPES) {
	const params = new URLSearchParams({
		client_id: clientId,
		redirect_uri: redirectUri,
		response_type: 'code',
		scope: scopes.join(' '),
		access_type: 'offline',
		include_granted_scopes: 'true',
		// Force the consent screen so Google always returns a refresh token.
		// Without this, a second connect silently yields access-only and the
		// studio loses Drive access when the access token expires.
		prompt: 'consent',
		state
	});
	return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/**
 * Exchange an auth code for tokens.
 * @param {{clientId: string, clientSecret: string, redirectUri: string}} cfg
 * @param {string} code
 * @returns {Promise<{access_token: string, refresh_token?: string, expires_in?: number, scope?: string}>}
 */
export async function exchangeCode(cfg, code) {
	const res = await fetch(AUTH_BASE, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			client_id: cfg.clientId,
			client_secret: cfg.clientSecret,
			redirect_uri: cfg.redirectUri,
			grant_type: 'authorization_code',
			code
		})
	});
	if (!res.ok) {
		throw new Error(`token exchange failed: ${res.status} ${await res.text()}`);
	}
	return res.json();
}

/**
 * Fetch the connected account's identity for display in /settings.
 * @param {string} accessToken
 */
export async function fetchAccountEmail(accessToken) {
	const res = await fetch(USERINFO, {
		headers: { Authorization: `Bearer ${accessToken}` }
	});
	if (!res.ok) return { email: null, name: null };
	const body = await res.json();
	return { email: body?.email ?? null, name: body?.name ?? null };
}

/**
 * Read the studio's Google connection row.
 * @param {any} admin @param {string} userId @param {string} [table]
 */
export async function getConnection(admin, userId, table = DRIVE_TABLE) {
	const { data, error } = await admin
		.from(table)
		.select('id, user_id, google_account_email, google_account_name, token_expires_at, scope, connected_at')
		.eq('user_id', userId)
		.maybeSingle();
	if (error) { console.error('google connection lookup failed:', errorText(error)); throw new Error('google connection lookup failed.'); }
	return data ?? null;
}

/**
 * Upsert tokens for a user. Stores the refresh token even when Google omits it
 * from a re-consent response, so a reconnect can never wipe a working refresh
 * token with an empty string.
 *
 * @param {any} admin @param {string} userId @param {any} tokens
 * @param {{email: string|null, name: string|null}} identity
 * @param {string} [table]
 */
export async function saveTokens(admin, userId, tokens, identity, table = DRIVE_TABLE) {
	const expiresAt = tokens.expires_in
		? new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString()
		: null;

	const { data: existing } = await admin
		.from(table)
		.select('refresh_token')
		.eq('user_id', userId)
		.maybeSingle();

	const refreshToken = tokens.refresh_token || existing?.refresh_token;
	if (!refreshToken) throw new Error('Google did not return a refresh token. Reconnect and accept all requested permissions.');

	const row = {
		user_id: userId,
		access_token: tokens.access_token,
		refresh_token: refreshToken,
		token_expires_at: expiresAt,
		scope: tokens.scope ?? null,
		google_account_email: identity.email ?? null,
		google_account_name: identity.name ?? null,
		updated_at: new Date().toISOString()
	};

	const { error } = await admin
		.from(table)
		.upsert(row, { onConflict: 'user_id' });
	if (error) { console.error('could not store Google tokens:', errorText(error)); throw new Error('could not store Google tokens.'); }
}

/**
 * Return a usable access token, refreshing first when it is expired or about to
 * be. Mutates the stored token when it refreshes.
 *
 * @param {any} admin @param {string} userId @param {{clientId: string, clientSecret: string}} cfg
 * @param {string} [table]
 * @returns {Promise<string>}
 */
export async function ensureAccessToken(admin, userId, cfg, table = DRIVE_TABLE) {
	const { data, error } = await admin
		.from(table)
		.select('access_token, refresh_token, token_expires_at')
		.eq('user_id', userId)
		.maybeSingle();
	if (error) { console.error('google connection lookup failed:', errorText(error)); throw new Error('google connection lookup failed.'); }
	if (!data) throw new Error('NOT_CONNECTED');

	const expiry = data.token_expires_at ? Date.parse(data.token_expires_at) : 0;
	if (data.access_token && (!expiry || expiry - Date.now() > EXPIRY_SKEW_MS)) {
		return data.access_token;
	}

	const res = await fetch(AUTH_BASE, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			client_id: cfg.clientId,
			client_secret: cfg.clientSecret,
			refresh_token: data.refresh_token,
			grant_type: 'refresh_token'
		})
	});
	if (!res.ok) {
		// A dead refresh token means consent was revoked at Google. Clearing the
		// row is the only honest state — leaving it would show "Connected"
		// forever while every import 401s.
		await admin.from(table).delete().eq('user_id', userId);
		throw new Error('Google access expired. Reconnect in settings.');
	}

	const tokens = await res.json();
	await admin
		.from(table)
		.update({
			access_token: tokens.access_token,
			token_expires_at: tokens.expires_in
				? new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString()
				: null,
			updated_at: new Date().toISOString()
		})
		.eq('user_id', userId);

	return tokens.access_token;
}

/**
 * List the children of a Drive folder ('root' for the user's root).
 * @param {string} accessToken
 * @param {string} folderId
 * @param {string|null} pageToken
 * @returns {Promise<{files: any[], nextPageToken: string|null}>}
 */
export async function listFolder(accessToken, folderId = 'root', pageToken = null) {
	const params = new URLSearchParams({
		q: `'${folderId}' in parents and trashed = false`,
		fields: 'nextPageToken, files(id, name, mimeType, size, modifiedTime, iconLink)',
		orderBy: 'folder,name_natural',
		pageSize: '200',
		supportsAllDrives: 'true',
		includeItemsFromAllDrives: 'true',
		corpora: 'user'
	});
	if (pageToken) params.set('pageToken', pageToken);

	const res = await fetch(`${DRIVE_FILES}?${params}`, {
		headers: { Authorization: `Bearer ${accessToken}` }
	});
	if (!res.ok) throw new Error(`drive list failed: ${res.status} ${await res.text()}`);
	const body = await res.json();
	return { files: body.files ?? [], nextPageToken: body.nextPageToken ?? null };
}

/** @param {string} accessToken @param {string} fileId */
export async function getFileMeta(accessToken, fileId) {
	const params = new URLSearchParams({
		fields: 'id, name, mimeType, size, modifiedTime',
		supportsAllDrives: 'true'
	});
	const res = await fetch(`${DRIVE_FILES}/${encodeURIComponent(fileId)}?${params}`, {
		headers: { Authorization: `Bearer ${accessToken}` }
	});
	if (!res.ok) throw new Error(`drive metadata failed: ${res.status}`);
	return res.json();
}

/**
 * Download a file's bytes. Note Drive's own cap: the files.get?alt=media route
 * refuses files over ~10 MB for some types; MAX_IMPORT_BYTES pre-checks so we
 * fail with our own message instead of Drive's.
 * @param {string} accessToken @param {string} fileId
 * @returns {Promise<ArrayBuffer>}
 */
export async function downloadFile(accessToken, fileId) {
	const params = new URLSearchParams({ alt: 'media', supportsAllDrives: 'true' });
	const res = await fetch(`${DRIVE_FILES}/${encodeURIComponent(fileId)}?${params}`, {
		headers: { Authorization: `Bearer ${accessToken}` }
	});
	if (!res.ok) throw new Error(`drive download failed: ${res.status} ${await res.text()}`);
	return res.arrayBuffer();
}

/**
 * Revoke at Google and delete local tokens. Revoke is best-effort: if Google is
 * unreachable we still clear the row, because leaving a token we can no longer
 * use is worse than a token the user already revoked.
 * @param {any} admin @param {string} userId @param {string} [table]
 */
export async function revokeAndDelete(admin, userId, table = DRIVE_TABLE) {
	const { data } = await admin
		.from(table)
		.select('access_token, refresh_token')
		.eq('user_id', userId)
		.maybeSingle();

	if (data?.refresh_token || data?.access_token) {
		try {
			await fetch(AUTH_REVOKE, {
				method: 'POST',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({ token: data.refresh_token || data.access_token })
			});
		} catch (e) {
			console.error('drive revoke failed (local tokens still cleared):', /** @type {any} */ (e)?.message);
		}
	}

	const { error } = await admin.from(table).delete().eq('user_id', userId);
	if (error) { console.error('could not clear Google tokens:', errorText(error)); throw new Error('could not clear Google tokens.'); }
	return { hadConnection: !!data };
}

/**
 * Recursively list every file id under a folder (depth-capped).
 * @param {string} accessToken @param {string} folderId
 * @param {{maxDepth?: number, maxFiles?: number}} [opts]
 */
export async function walkFolder(accessToken, folderId, opts = {}) {
	const maxDepth = opts.maxDepth ?? 6;
	const maxFiles = opts.maxFiles ?? 500;
	/** @type {string[]} */
	const out = [];
	/** @type {string[]} */
	let queue = [folderId];
	let depth = 0;

	while (queue.length && out.length < maxFiles && depth <= maxDepth) {
		const next = [];
		for (const fid of queue) {
			let pageToken = null;
			do {
				const batch = await listFolder(accessToken, fid, pageToken);
				for (const f of batch.files) {
					if (f.mimeType === 'application/vnd.google-apps.folder') {
						next.push(f.id);
					} else {
						out.push(f.id);
					}
					if (out.length >= maxFiles) break;
				}
				pageToken = batch.nextPageToken;
			} while (pageToken && out.length < maxFiles);
		}
		queue = next;
		depth += 1;
	}
	return out;
}