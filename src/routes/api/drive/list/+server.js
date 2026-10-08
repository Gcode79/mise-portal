// POST /api/drive/list
// Lists the contents of one Drive folder for the picker. Returns names, ids,
// sizes and types ONLY — never a token, never a webViewLink (which would leak
// the studio's Drive ids into the client). Called by the vault picker.
import { error, json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_DRIVE_IMPORT } from '$lib/features.js';
import { ensureAccessToken, listFolder, NATIVE_GOOGLE_TYPES, MAX_IMPORT_BYTES } from '$lib/googleDrive.js';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ locals, request }) => {
	if (!locals.user) throw error(401, 'Not signed in.');
	if (!(await isFeatureEnabled(FLAG_DRIVE_IMPORT))) {
		throw error(404, 'Drive import is not available.');
	}

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Drive import is for studio accounts.');

	const { env } = serverEnv();
	if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
		throw error(503, 'Google Drive is not configured on this deployment.');
	}

	let folderId = 'root';
	let pageToken = null;
	try {
		const body = await request.json();
		if (typeof body?.folderId === 'string' && body.folderId.length > 0) folderId = body.folderId;
		if (typeof body?.pageToken === 'string') pageToken = body.pageToken;
	} catch {
		// Empty body is valid: list the root folder.
	}

	let accessToken;
	try {
		accessToken = await ensureAccessToken(getAdminClient(), locals.user.id, {
			clientId: env.GOOGLE_CLIENT_ID,
			clientSecret: env.GOOGLE_CLIENT_SECRET
		});
	} catch (e) {
		const msg = /** @type {any} */ (e)?.message || '';
		if (msg === 'NOT_CONNECTED') throw error(409, 'Connect Google Drive in settings first.');
		throw error(401, msg || 'Drive access expired. Reconnect in settings.');
	}

	let page;
	try {
		page = await listFolder(accessToken, folderId, pageToken);
	} catch (e) {
		console.error('drive list failed:', /** @type {any} */ (e)?.message);
		throw error(502, 'Could not read that Drive folder. Try again.');
	}

	// Map to a minimal picker shape and pre-compute why an item cannot be
	// imported, so the UI can disable it instead of failing mid-import.
	const items = page.files.map((f) => {
		const isFolder = f.mimeType === FOLDER_MIME;
		const size = Number(f.size || 0);
		const native = NATIVE_GOOGLE_TYPES.includes(f.mimeType);
		let blockedReason = null;
		if (!isFolder && native) {
			blockedReason = 'Google Docs/Sheets/Slides have no downloadable file. Download it first.';
		} else if (!isFolder && size > MAX_IMPORT_BYTES) {
			blockedReason = `Larger than the ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)} MB direct-import limit.`;
		}
		return {
			id: f.id,
			name: f.name,
			isFolder,
			mimeType: f.mimeType,
			size,
			modifiedTime: f.modifiedTime ?? null,
			importable: isFolder || !blockedReason,
			blockedReason
		};
	});

	return json({ folderId, items, nextPageToken: page.nextPageToken });
};