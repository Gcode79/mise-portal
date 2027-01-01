// POST /api/projects/[projectId]/contracts/[contractId]/sign — the client
// signs a sent contract by typing their full name.
//
// Client-leg only: the caller must be the project's client (canAccessProject
// role === 'client'), and the typed signer email must match their own —
// signContract() re-verifies against the project record server-side.
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getSupabase } from '$lib/supabaseClient.js';
import { canAccessProject, isClientSuspended } from '$lib/vault.js';
import { getUserRole, ROLE_CLIENT } from '$lib/roles.js';
import { signContract, getContract } from '$lib/contracts.js';
import { notifyStudioContractSigned } from '$lib/email.js';
import { getInvoiceAgency } from '$lib/invoices.js';
import { getClientIp } from '$lib/clientIp.js';
import { errorText } from '$lib/log.js';

export const POST = async ({ params, locals, request, getClientAddress }) => {
	const user = locals.user;
	if (!user?.email) throw error(401, 'Not signed in.');

	const admin = getAdminClient();
	const { data: project } = await admin
		.from('projects')
		.select('id, agency_id, client_email, project_name, is_archived, client_suspended')
		.eq('id', params.projectId)
		.maybeSingle();
	if (!project) throw error(404, 'Project not found.');

	const access = await canAccessProject(locals.supabase ?? /** @type {any} */ (getSupabase)(), user, project);
	if (!access.allowed) throw error(403, access.reason || 'Not allowed.');
	if (access.role !== ROLE_CLIENT) throw error(403, 'Only the project client can sign.');
	if (isClientSuspended(project, access)) throw error(403, 'Client access to this project is suspended.');

	let /** @type {any} */ body = {};
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Invalid request body.');
	}

	try {
		const contract = await signContract(admin, {
			contractId: params.contractId,
			projectId: params.projectId,
			signerName: body.signerName,
			signerEmail: user.email,
			ip: getClientIp(request, getClientAddress()),
			userAgent: request.headers.get('user-agent')
		});

		// Best-effort studio notification — never fails the signing.
		try {
			const agency = await getInvoiceAgency(admin, project.agency_id);
			if (agency?.email) {
				await notifyStudioContractSigned({
					email: agency.email,
					studioName: agency.studio_name,
					contractTitle: contract.title,
					signerName: contract.signer_name,
					projectName: project.project_name
				});
			}
		} catch (notifyErr) {
			console.error('contract-signed studio notify failed:', errorText(notifyErr));
		}
		return json({ contract });
	} catch (err) {
		if (err && typeof err === 'object' && 'status' in err) throw err;
		const message = err instanceof Error ? err.message : 'Signing failed.';
		const status = message.includes('archived') ? 410 : 400;
		throw error(status, message);
	}
};
