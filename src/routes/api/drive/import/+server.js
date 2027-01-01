// POST /api/drive/import
// Imports one Drive selection into a project vault. Server-side end to end:
// the studio's token never reaches the client, and Drive bytes are streamed
// into our own storage bucket rather than through the browser.
//
// Body: { projectId, fileId, isFolder? }
//
// One target per request so the client can drive a real per-item progress bar
// and retry individual failures instead of all-or-nothing.
import { error, json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_DRIVE_IMPORT } from '$lib/features.js';
import { loadSubscriptionProfile, requireStudioWriteAccess } from '$lib/subscription.js';
import {
	canAccessProject,
	canManageVault,
	loadProjectForUser,
	sniffContent,
	vaultCapForPlan,
	studioUsage,
	formatBytes
} from '$lib/vault.js';
import {
	ensureAccessToken,
	getFileMeta,
	downloadFile,
	walkFolder,
	NATIVE_GOOGLE_TYPES,
	MAX_IMPORT_BYTES
} from '$lib/googleDrive.js';
import { errorText } from '$lib/log.js';

const BUCKET = 'workspace_files';
const SNIFF_BYTES = 512;
const FOLDER_MIME = 'application/vnd.google-apps.folder';
// Ceiling on how many files one folder request will pull in, so a "select all
// on My Drive" click cannot hold a Worker request open indefinitely.
const MAX_FOLDER_IMPORT = 25;

/**
 * Resolve the target project and assert the caller may manage its vault.
 * Mirrors vault/[projectId]/+page.server.js exactly, via the shared helpers so
 * the access rule is defined once.
 * @param {any} locals @param {string} projectId
 */
async function requireVaultManager(locals, projectId) {
	if (!locals.user) throw error(401, 'Not signed in.');
	const client = locals.supabase;
	const { project } = await loadProjectForUser(client, locals.user, projectId);
	if (!project) throw error(404, 'Project not found.');
	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this vault.');
	if (!canManageVault(access)) throw error(403, 'Only the owning studio can manage the vault.');
	return project;
}

/**
 * Pull one Drive file into the vault.
 * @param {any} admin @param {string} accessToken @param {any} project @param {string} userId @param {string} fileId @param {{bytes: number}} cap @param {{bytes: number}} used
 * @returns {Promise<{ok: true, file: any} | {ok: false, name: string, reason: string}>}
 */
async function importOne(admin, accessToken, project, userId, fileId, cap, used) {
	const meta = await getFileMeta(accessToken, fileId);

	if (NATIVE_GOOGLE_TYPES.includes(meta.mimeType)) {
		return { ok: false, name: meta.name, reason: 'Google Docs/Sheets/Slides have no downloadable file.' };
	}
	if (!meta.size) {
		return { ok: false, name: meta.name, reason: 'Drive did not report a file size.' };
	}
	const size = Number(meta.size);
	if (size > MAX_IMPORT_BYTES) {
		return { ok: false, name: meta.name, reason: `Larger than the ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)} MB direct-import limit.` };
	}
	if (used.bytes + size > cap.bytes) {
		return { ok: false, name: meta.name, reason: `Would exceed your ${formatBytes(cap.bytes)} studio cap.` };
	}

	const buffer = await downloadFile(accessToken, fileId);
	const bytes = new Uint8Array(buffer);

	// Same trust rule as the browser upload path: the extension and Drive's
	// reported mimeType are attacker-controlled and never decide the type.
	const head = bytes.slice(0, SNIFF_BYTES);
	const { contentType, previewKind } = sniffContent(head);

	const safeName = String(meta.name || 'file').replace(/[^\w.\-]+/g, '_').slice(0, 120);
	const objectPath = `${project.id}/vault/${crypto.randomUUID()}-${safeName}`;

	const { error: upErr } = await admin.storage
		.from(BUCKET)
		.upload(objectPath, bytes, { contentType, upsert: false });
	if (upErr) {
		console.error('drive import upload failed:', errorText(upErr));
		return { ok: false, name: meta.name, reason: 'Could not store the file.' };
	}

	const { data: row, error: insErr } = await admin
		.from('project_files')
		.insert({
			project_id: project.id,
			file_name: meta.name,
			file_size: bytes.byteLength,
			file_path: objectPath,
			uploaded_by: userId,
			content_type: contentType,
			preview_kind: previewKind,
			is_vault: true,
			released_at: null
		})
		.select('id, file_name, file_size, content_type, preview_kind, released_at, created_at')
		.single();

	if (insErr) {
		// Never leave an orphaned object behind when the row fails.
		await admin.storage.from(BUCKET).remove([objectPath]);
		console.error('drive import row insert failed:', errorText(insErr));
		if (/STORAGE_CAP_EXCEEDED/.test(insErr.message || '')) {
			return { ok: false, name: meta.name, reason: 'Storage full — studio cap reached.' };
		}
		return { ok: false, name: meta.name, reason: 'Could not record the file.' };
	}

	used.bytes += bytes.byteLength;
	return { ok: true, file: row };
}

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ locals, request }) => {
	if (!(await isFeatureEnabled(FLAG_DRIVE_IMPORT))) {
		throw error(404, 'Drive import is not available.');
	}

	const { env } = serverEnv();
	if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
		throw error(503, 'Google Drive is not configured on this deployment.');
	}

	let body;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Missing request body.');
	}
	const projectId = typeof body?.projectId === 'string' ? body.projectId : '';
	const fileId = typeof body?.fileId === 'string' ? body.fileId : '';
	const isFolder = body?.isFolder === true;
	if (!projectId || !fileId) throw error(400, 'Missing projectId or fileId.');

	const project = await requireVaultManager(locals, projectId);
	const user = /** @type {any} */ (locals.user);

	// Same subscription gate as the browser upload path — nothing billable
	// starts until this passes.
	{
		const role = await getUserRole(locals.supabase, user);
		const profile = await loadSubscriptionProfile(locals.supabase, user.id);
		const blocked = requireStudioWriteAccess(
			{
				role,
				subscription_status: profile?.subscription_status,
				subscription_past_due_since: profile?.subscription_past_due_since,
				trial_ends_at: profile?.trial_ends_at
			},
			/** @type {any} */ (failStub)
		);
		if (blocked) throw error(402, 'Your subscription needs attention before importing files.');
	}

	const admin = getAdminClient();

	let accessToken;
	try {
		accessToken = await ensureAccessToken(admin, user.id, {
			clientId: env.GOOGLE_CLIENT_ID,
			clientSecret: env.GOOGLE_CLIENT_SECRET
		});
	} catch (e) {
		const msg = /** @type {any} */ (e)?.message || '';
		if (msg === 'NOT_CONNECTED') throw error(409, 'Connect Google Drive in settings first.');
		throw error(401, msg || 'Drive access expired. Reconnect in settings.');
	}

	const { data: agency } = project.agency_id
		? await admin.from('users').select('plan').eq('id', project.agency_id).maybeSingle()
		: { data: null };
	const cap = { bytes: vaultCapForPlan(agency?.plan ?? 'solo') };
	const used = { bytes: await studioUsage(admin, project.agency_id) };

	// A folder expands to its descendant file ids, depth-capped server-side.
	let targets = [{ fileId, isFolder: false, name: null }];
	if (isFolder) {
		const ids = await walkFolder(accessToken, fileId, { maxFiles: MAX_FOLDER_IMPORT });
		targets = ids.map((id) => ({ fileId: id, isFolder: false, name: null }));
		if (targets.length === 0) {
			return json({ imported: [], skipped: [], note: 'That folder has no importable files.' });
		}
	}

	/** @type {any[]} */
	const imported = [];
	/** @type {any[]} */
	const skipped = [];

	for (const target of targets) {
		try {
			const result = await importOne(admin, accessToken, project, user.id, target.fileId, cap, used);
			if (result.ok) imported.push(result.file);
			else skipped.push({ name: result.name, reason: result.reason });
		} catch (e) {
			console.error('drive import item failed:', /** @type {any} */ (e)?.message);
			skipped.push({ name: target.name, reason: 'Import failed.' });
		}
	}

	if (imported.length) {
		await admin.from('project_activities').insert({
			project_id: project.id,
			action_type: 'vault_upload',
			description: `Imported ${imported.length} file${imported.length === 1 ? '' : 's'} from Google Drive — locked until released`
		});
	}

	return json({
		imported,
		skipped,
		truncated: isFolder && targets.length >= MAX_FOLDER_IMPORT
			? `Folder import stopped at ${MAX_FOLDER_IMPORT} files. Import the rest by selecting them directly.`
			: null
	});
};

/** requireStudioWriteAccess only needs a callable; we convert to a throw. */
/** @param {{status?: number}} [status] */
function failStub(status) {
	const err = new Error('subscription');
	/** @type {any} */ (err).status = status?.status ?? 402;
	throw err;
}