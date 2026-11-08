// GET  /api/projects/[projectId]/contracts — list the project's contracts.
// POST /api/projects/[projectId]/contracts — create a draft contract.
//
// Studio-only: the caller must own the project (or be admin). Clients see
// contracts through the project page, which gates signing to the client leg.
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { canAccessProject, canWriteProject } from '$lib/vault.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { createContract, listContracts } from '$lib/contracts.js';
import { studioWriteAccess } from '$lib/subscription.js';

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

export const GET = async ({ params, locals }) => {
	await projectGate(locals, params.projectId, false);
	const contracts = await listContracts(getAdminClient(), params.projectId);
	return json({ contracts });
};

export const POST = async ({ params, locals, request }) => {
	await projectGate(locals, params.projectId, true);
	// Studio write access: subscription must allow writes (API route adaptation —
	// requireStudioWriteAccess expects (user, fail) for form actions; here we
	// check directly and throw a 403 via error()).
	// ownProject() above already threw 401 if no user, so locals.user is set.
	const access = studioWriteAccess(/** @type {any} */ (locals.user));
	if (!access.allowed) throw error(403, access.message || 'Subscription does not allow writes.');

	/** @type {any} */
	let body = {};
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Invalid request body.');
	}
	try {
		const contract = await createContract(getAdminClient(), {
			projectId: params.projectId,
			agencyId: /** @type {any} */ (locals.user).id,
			title: body.title,
			body: body.body
		});
		return json({ contract }, { status: 201 });
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Contract creation failed.';
		const status = message.includes('archived') ? 410 : 400;
		throw error(status, message);
	}
};
