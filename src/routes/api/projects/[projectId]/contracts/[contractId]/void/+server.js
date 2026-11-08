// POST /api/projects/[projectId]/contracts/[contractId]/void — void a draft
// or sent contract. Signed contracts are immutable and cannot be voided.
// Studio-only (project owner or admin).
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { canAccessProject, canWriteProject } from '$lib/vault.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { voidContract } from '$lib/contracts.js';
import { requireStudioWriteAccess } from '$lib/subscription.js';

// Pass 2 Item 2 remediation (2026-11-07): the gate is the canAccessProject
// verdict, not a hand-rolled role test. Reads: an allowed studio-side
// verdict (owning agency, admin's own workspace, or a live support view —
// opt-in + session, read-only). Writes: canWriteProject — support
// sessions never authorize writes.
async function projectGate(/** @type {any} */ locals, /** @type {string} */ projectId, /** @type {boolean} */ write) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');
	const admin = getAdminClient();
	const { data: project } = await admin
		.from('projects')
		.select('id, agency_id, client_email')
		.eq('id', projectId)
		.maybeSingle();
	if (!project) throw error(404, 'Project not found.');
	const access = await canAccessProject(locals.supabase, user, project);
	if (!access.allowed) throw error(404, 'Project not found.');
	if (access.role !== ROLE_ADMIN && access.role !== ROLE_AGENCY) throw error(403, 'Agencies only.');
	if (write && !canWriteProject(access)) {
		throw error(403, access.supportView ? SUPPORT_VIEW_BLOCK_REASON : 'Not allowed.');
	}
	return access;
}

export const POST = async ({ params, locals }) => {
	await projectGate(locals, params.projectId, true);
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
