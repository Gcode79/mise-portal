// src/routes/vault/[projectId]/+page.server.js
// Studio-side vault: list, upload, and "Mark paid & release".
//
// Locking model: an upload lands LOCKED (released_at = null). The owning studio
// can always see its own originals. The client sees a manifest row and a locked
// badge, and the byte route refuses them until the studio releases the file.
import { error, fail, redirect } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import {
	canAccessProject,
	canManageVault,
	loadProjectForUser,
	sniffContent,
	vaultCapForPlan,
	studioUsage,
	formatBytes
} from '$lib/vault.js';
import { releaseVaultFile } from '$lib/vaultRelease.js';
import {
	requireStudioWriteAccess,
	loadSubscriptionProfile
} from '$lib/subscription.js';
import { getUserRole } from '$lib/roles.js';
import { isFeatureEnabled, FLAG_DRIVE_IMPORT } from '$lib/features.js';

const BUCKET = 'workspace_files';
const SNIFF_BYTES = 512;

/**
 * Load a project and assert the caller may manage its vault.
 * @param {any} client @param {any} locals @param {string} projectId
 */
async function requireVaultManager(client, locals, projectId) {
	if (!locals.user) throw error(401, 'Not signed in.');

	// Member-aware load: magic-invite members reach this page read-only
	// (canManageVault denies them below); the management gate is unchanged.
	const { project } = await loadProjectForUser(client, locals.user, projectId);

	if (!project) throw error(404, 'Project not found.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this vault.');
	if (!canManageVault(access)) throw error(403, 'Only the owning studio can manage the vault.');

	return project;
}

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ params, locals }) => {
	const client = locals.supabase;
	if (!locals.user) throw error(401, 'Not signed in.');

	// AC-5 RETIREMENT (2026-10-14): the vault is a panel now, not a
	// page — the storage meter, upload, Drive import, and manual
	// release are homed in /project/[id]'s Files panel, which this
	// redirect opens directly. The byte routes (/f, /preview) are
	// separate routes and are NOT redirected; the actions below stay
	// in place (no data path deleted).
	if (params.projectId) throw redirect(303, `/project/${params.projectId}#vault`);

	const { project } = await loadProjectForUser(client, locals.user, params.projectId);

	if (!project) throw error(404, 'Project not found.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this vault.');

	const admin = getAdminClient();

	// The studio's plan sets the cap. Unknown plan falls back to the lowest.
	const { data: agency } = project.agency_id
		? await admin.from('users').select('plan').eq('id', project.agency_id).maybeSingle()
		: { data: null };
	const plan = agency?.plan ?? 'solo';
	const cap = vaultCapForPlan(plan);
	// Studio-wide aggregate usage, not per-project: the 100 GB / 500 GB / 2 TB tier
	// caps apply to the studio's total bytes across every project.
	const used = await studioUsage(admin, project.agency_id);

	const { data: files } = await admin
		.from('project_files')
		.select('id, file_name, file_size, content_type, preview_kind, released_at, created_at')
		.eq('project_id', project.id)
		.eq('is_vault', true)
		.is('deleted_at', null)
		.order('created_at', { ascending: false });

	const canManage = canManageVault(access);

	// Drive picker availability. A studio with no Drive connection is still
	// shown the entry point so they can go connect — the picker itself handles
	// the "not connected" case with a link to settings.
	let drive = { enabled: false, connected: false };
	if (canManage && (await isFeatureEnabled(FLAG_DRIVE_IMPORT))) {
		let conn = null;
		try {
			const { getConnection } = await import('$lib/googleDrive.js');
			conn = await getConnection(admin, locals.user.id);
		} catch (e) {
			console.error('drive connection check failed:', /** @type {any} */ (e)?.message);
		}
		drive = { enabled: true, connected: !!conn };
	}

	return {
		project: { id: project.id, project_name: project.project_name, client_email: project.client_email },
		files: files || [],
		canManage,
		drive,
		usage: { used, cap, plan, usedLabel: formatBytes(used), capLabel: formatBytes(cap) }
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	upload: async (event) => {
		const { request, params, locals } = /** @type {any} */ (event);
		const user = /** @type {any} */ (locals?.user);
		if (!user) throw error(401, 'Not signed in.');
		const client = locals.supabase;
		const project = await requireVaultManager(client, locals, params.projectId);
		const admin = getAdminClient();

		// Subscription gate: a studio past grace can't upload new files.
		// Runs before the cap check and the byte write — nothing billable
		// starts until the gate passes.
		{
			const role = await getUserRole(client, user);
			const profile = await loadSubscriptionProfile(client, user.id);
			const blocked = requireStudioWriteAccess(
				{ role, subscription_status: profile?.subscription_status, subscription_past_due_since: profile?.subscription_past_due_since, trial_ends_at: profile?.trial_ends_at },
				fail
			);
			if (blocked) return blocked;
		}

		const formData = await request.formData();
		const file = formData.get('file');

		// No extension or MIME allowlist. Every format is accepted; the lock is
		// on access, never on type. An .exe, .psd or .blend uploads exactly like
		// a .png and simply gets a manifest row.
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { error: 'Choose a file to upload.' });
		}

		// Enforce the studio-wide cap BEFORE writing bytes. The trg_storage_cap
		// trigger (migration 015) is the atomic backstop; this pre-check
		// gives the friendly message without a wasted upload.
		const { data: agency } = project.agency_id
			? await admin.from('users').select('plan').eq('id', project.agency_id).maybeSingle()
			: { data: null };
		const cap = vaultCapForPlan(agency?.plan ?? 'solo');
		const used = await studioUsage(admin, project.agency_id);

		if (used + file.size > cap) {
			return fail(413, {
				error: `Storage full. This upload is ${formatBytes(file.size)}, which would exceed your ${formatBytes(cap)} ${agency?.plan ?? 'solo'} studio cap (${formatBytes(used)} already used across all projects).`,
				used,
				cap
			});
		}

		// Sniff the real bytes. The extension and the browser's Content-Type are
		// attacker-controlled and are never trusted.
		const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
		const { contentType, previewKind } = sniffContent(head);

		// Unpredictable object key: the path is a random UUID, so a stored file
		// is not reachable by guessing a name.
		const safeName = file.name.replace(/[^\w.\-]+/g, '_').slice(0, 120);
		const objectPath = `${project.id}/vault/${crypto.randomUUID()}-${safeName}`;

		const { error: upErr } = await admin.storage
			.from(BUCKET)
			.upload(objectPath, file, { contentType, upsert: false });
		if (upErr) {
			console.error('vault upload failed:', upErr);
			return fail(500, { error: 'Upload failed. Please try again.' });
		}

		const { data: row, error: insErr } = await admin
			.from('project_files')
			.insert({
				project_id: project.id,
				file_name: file.name,
				file_size: file.size,
				file_path: objectPath,
				uploaded_by: user.id,
				content_type: contentType,
				preview_kind: previewKind,
				is_vault: true,
				released_at: null
			})
			.select('id, file_name, file_size, content_type, preview_kind, released_at, created_at')
			.single();

		if (insErr) {
			// Do not leave an orphaned object behind if the row failed.
			await admin.storage.from(BUCKET).remove([objectPath]);
			console.error('vault row insert failed:', insErr);
			// The trg_storage_cap trigger is the atomic backstop behind the
			// pre-check above; a concurrent upload may have filled the cap
			// between the check and this insert.
			if (/STORAGE_CAP_EXCEEDED/.test(insErr.message || '')) {
				return fail(413, { error: 'Storage full — your studio cap was reached. Upgrade your plan for more space.' });
			}
			return fail(500, { error: 'Upload could not be recorded. Please try again.' });
		}

		await admin.from('project_activities').insert({
			project_id: project.id,
			action_type: 'vault_upload',
			description: `Uploaded ${file.name} (${formatBytes(file.size)}) to the vault — locked until released`
		});

		return { success: true, file: row };
	},

	release: async (event) => {
		const { request, params, locals } = /** @type {any} */ (event);
		const user = /** @type {any} */ (locals?.user);
		if (!user) throw error(401, 'Not signed in.');
		const client = locals.supabase;
		const project = await requireVaultManager(client, locals, params.projectId);

		const formData = await request.formData();
		const fileId = formData.get('file_id');
		if (!fileId || typeof fileId !== 'string') {
			return fail(400, { releaseFailed: true, error: 'Missing file id.' });
		}

		// Single release path (see $lib/vaultRelease.js): the guarded update,
		// activity trail, and client email live there, shared with the
		// payment webhook so the two triggers can never drift apart.
		try {
			const { released, fileName } = await releaseVaultFile({
				project,
				fileId,
				releasedBy: user.id
			});
			if (!released) return fail(400, { releaseFailed: true, error: 'That file is already released.' });
			return { success: true, releasedId: fileId, fileName };
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not release that file.';
			console.error('vault release failed:', message);
			if (message === 'File not found in this vault.') {
				return fail(404, { releaseFailed: true, error: message });
			}
			return fail(500, { releaseFailed: true, error: 'Could not release that file.' });
		}
	}
};
