// POST /api/projects/[projectId]/contracts/[contractId]/void — void a draft
// or sent contract. Signed contracts are immutable and cannot be voided.
// Studio-only (project owner or admin).
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { voidContract } from '$lib/contracts.js';
import { studioWriteAccess, loadSubscriptionProfile } from '$lib/subscription.js';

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
	// Studio write access, loaded-profile pattern (as the create route):
	// requireStudioWriteAccess(locals) passed the whole locals object as the
	// profile, so the gate read an undefined role and never applied at all.
	const gateRole = await getUserRole(locals.supabase, /** @type {any} */ (locals.user));
	const gateProfile = await loadSubscriptionProfile(locals.supabase, /** @type {any} */ (locals.user).id);
	const access = studioWriteAccess({
		role: gateRole,
		subscription_status: gateProfile?.subscription_status,
		subscription_past_due_since: gateProfile?.subscription_past_due_since
	});
	if (!access.allowed) throw error(403, access.message || 'Subscription does not allow writes.');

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
