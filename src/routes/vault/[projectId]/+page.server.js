// src/routes/vault/[projectId]/+page.server.js
// Studio-side vault: list, upload, and "Mark paid & release".
//
// Locking model: an upload lands LOCKED (released_at = null). The owning studio
// can always see its own originals. The client sees a manifest row and a locked
// badge, and the byte route refuses them until the studio releases the file.
import { error, fail } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import {
	canAccessProject,
	canManageVault,
	sniffContent,
	vaultCapForPlan,
	formatBytes
} from '$lib/vault.js';
import { sendEmail } from '$lib/email.js';

const BUCKET = 'workspace_files';
const SNIFF_BYTES = 512;

/**
 * Load a project and assert the caller may manage its vault.
 * @param {any} client @param {any} locals @param {string} projectId
 */
async function requireVaultManager(client, locals, projectId) {
	if (!locals.user) throw error(401, 'Not signed in.');

	const { data: project } = await client
		.from('projects')
		.select('*')
		.eq('id', projectId)
		.single();

	if (!project) throw error(404, 'Project not found.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this vault.');
	if (!canManageVault(access)) throw error(403, 'Only the owning studio can manage the vault.');

	return project;
}

/**
 * Current vault usage for a project, in bytes.
 * @param {any} admin @param {string} projectId
 */
async function vaultUsage(admin, projectId) {
	const { data, error: err } = await admin
		.from('project_files')
		.select('file_size')
		.eq('project_id', projectId)
		.eq('is_vault', true);
	if (err) throw new Error(`vault usage lookup failed: ${err.message}`);
	return (data || []).reduce(
		/** @param {number} sum @param {{file_size: number}} r */
		(sum, r) => sum + Number(r.file_size || 0),
		0
	);
}

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ params, locals }) => {
	const client = locals.supabase;
	if (!locals.user) throw error(401, 'Not signed in.');

	const { data: project } = await client
		.from('projects')
		.select('*')
		.eq('id', params.projectId)
		.single();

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
	const used = await vaultUsage(admin, project.id);

	const { data: files } = await admin
		.from('project_files')
		.select('id, file_name, file_size, content_type, preview_kind, released_at, created_at')
		.eq('project_id', project.id)
		.eq('is_vault', true)
		.order('created_at', { ascending: false });

	return {
		project: { id: project.id, project_name: project.project_name, client_email: project.client_email },
		files: files || [],
		canManage: canManageVault(access),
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

		const formData = await request.formData();
		const file = formData.get('file');

		// No extension or MIME allowlist. Every format is accepted; the lock is
		// on access, never on type. An .exe, .psd or .blend uploads exactly like
		// a .png and simply gets a manifest row.
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { error: 'Choose a file to upload.' });
		}

		// Enforce the cap BEFORE writing bytes.
		const { data: agency } = project.agency_id
			? await admin.from('users').select('plan').eq('id', project.agency_id).maybeSingle()
			: { data: null };
		const cap = vaultCapForPlan(agency?.plan ?? 'solo');
		const used = await vaultUsage(admin, project.id);

		if (used + file.size > cap) {
			return fail(413, {
				error: `Vault full. This upload is ${formatBytes(file.size)}, which would exceed the ${formatBytes(cap)} ${agency?.plan ?? 'solo'} cap (${formatBytes(used)} already used).`,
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
		const admin = getAdminClient();

		const formData = await request.formData();
		const fileId = formData.get('file_id');
		if (!fileId || typeof fileId !== 'string') {
			return fail(400, { error: 'Missing file id.' });
		}

		const { data: file } = await admin
			.from('project_files')
			.select('*')
			.eq('id', fileId)
			.eq('project_id', project.id)
			.eq('is_vault', true)
			.maybeSingle();

		if (!file) return fail(404, { error: 'File not found in this vault.' });
		if (file.released_at) return fail(400, { error: 'That file is already released.' });

		const { error: relErr } = await admin
			.from('project_files')
			.update({ released_at: new Date().toISOString(), released_by: user.id })
			.eq('id', fileId)
			.eq('project_id', project.id)
			.is('released_at', null);

		if (relErr) {
			console.error('vault release failed:', relErr);
			return fail(500, { error: 'Could not release that file.' });
		}

		// Event log, then client notification. Both of the mechanisms the app
		// already had: the activity feed the dashboard already renders, and
		// Resend via the extracted helper.
		await admin.from('project_activities').insert({
			project_id: project.id,
			action_type: 'vault_release',
			description: `Released ${file.file_name} — the client can now download it`
		});

		if (project.client_email) {
			await sendEmail(
				project.client_email,
				`${file.file_name} is ready — ${project.project_name}`,
				`Your studio released ${file.file_name} for ${project.project_name}.\n\nSign in to your portal to download it:\nhttps://miseportal.com/project/${project.id}\n`
			);
		}

		return { success: true, releasedId: fileId };
	}
};
