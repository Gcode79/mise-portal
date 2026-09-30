// GET  /api/projects/[projectId]/contracts — list the project's contracts.
// POST /api/projects/[projectId]/contracts — create a draft contract.
//
// Studio-only: the caller must own the project (or be admin). Clients see
// contracts through the project page, which gates signing to the client leg.
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { createContract, listContracts } from '$lib/contracts.js';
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

export const GET = async ({ params, locals }) => {
	await ownProject(locals, params.projectId);
	const contracts = await listContracts(getAdminClient(), params.projectId);
	return json({ contracts });
};

export const POST = async ({ params, locals, request }) => {
	await ownProject(locals, params.projectId);
	await requireStudioWriteAccess(locals);

	let body = {};
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Invalid request body.');
	}
	try {
		const contract = await createContract(getAdminClient(), {
			projectId: params.projectId,
			agencyId: locals.user.id,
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
