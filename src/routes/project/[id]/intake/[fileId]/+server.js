// GET /project/[id]/intake/[fileId] — the studio's download path
// for client intake files (Wave 3, Ruling 4).
//
// Intake is write-only for guests: no read path exists for them
// anywhere. The owning studio reads through here, gated to vault
// managers (canManageVault — which also vetoes read-only support
// view), serving ONLY is_intake rows of THIS project. Clients of
// the project never reach intake bytes: not through the vault byte
// route (is_vault-only) and not through here (manager-only).
import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject, canManageVault, loadProjectForUser, vaultResponseHeaders } from '$lib/vault.js';
import { errorText } from '$lib/log.js';

const BUCKET = 'workspace_files';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ params, locals, setHeaders }) => {
	if (!locals.user) throw error(401, 'Not signed in.');

	const client = locals.supabase;
	const { project } = await loadProjectForUser(client, locals.user, params.id);
	if (!project) throw error(404, 'Not found.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed || !canManageVault(access)) throw error(403, 'Only the owning studio can read intake files.');

	const admin = getAdminClient();
	const { data: file } = await admin
		.from('project_files')
		.select('*')
		.eq('id', params.fileId)
		.eq('project_id', params.id)
		.eq('is_intake', true)
		.is('deleted_at', null)
		.maybeSingle();
	if (!file) throw error(404, 'Not found.');

	const { data: blob, error: dlError } = await admin.storage.from(BUCKET).download(file.file_path);
	if (dlError || !blob) {
		console.error('intake download failed:', errorText(dlError));
		throw error(500, 'Could not read that file.');
	}
	const buffer = await blob.arrayBuffer();
	const headers = vaultResponseHeaders(file.content_type, file.file_name, 'attachment');
	setHeaders(headers);
	return new Response(buffer, { status: 200, headers });
};
