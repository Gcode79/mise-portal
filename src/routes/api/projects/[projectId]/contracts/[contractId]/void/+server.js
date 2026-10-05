// POST /api/projects/[projectId]/contracts/[contractId]/void — void a draft
// or sent contract. Signed contracts are immutable and cannot be voided.
// Studio-only (project owner or admin).
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { voidContract } from '$lib/contracts.js';
import { requireStudioWriteAccess } from '$lib/subscription.js';

async function ownProject(/** @type {any} */ locals, /** @type {string} */ projectId) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');
	const role = await getUserRole(locals.supabase, user);
	if (role === ROLE_ADMIN) return;
	if (role !== ROLE_AGENCY) throw error(403, 'Agencies only.');
	const admin = getAdminClient();
	const { data: project } = await admin
		.from('projects')
		.select('id, agency_id')
		.eq('id', projectId)
		.maybeSingle();
	if (!project || project.agency_id !== user.id) throw error(404, 'Project not found.');
}

export const POST = async ({ params, locals }) => {
	await ownProject(locals, params.projectId);
	await /** @type {any} */ (requireStudioWriteAccess)(locals);

	try {
		const contract = await voidContract(getAdminClient(), params.contractId, params.projectId);
		return json({ contract });
	} catch (err) {
		if (err && typeof err === 'object' && 'status' in err) throw err;
		const message = err instanceof Error ? err.message : 'Void failed.';
		const status = message.includes('archived') ? 410 : 400;
		throw error(status, message);
	}
};
