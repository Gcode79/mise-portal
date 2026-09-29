// DELETE /api/projects/[id]/invites/[inviteId] — revoke an invite link.
// Agency-only: the caller must own the project (or be admin).
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { revokeInvite } from '$lib/invites.js';

export const DELETE = async ({ params, locals }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');
	const role = await getUserRole(locals.supabase, user);
	if (role !== ROLE_ADMIN && role !== ROLE_AGENCY) throw error(403, 'Agencies only.');
	if (role === ROLE_AGENCY) {
		const admin = getAdminClient();
		const { data: project } = await admin
			.from('projects')
			.select('id, agency_id')
			.eq('id', params.id)
			.maybeSingle();
		if (!project || project.agency_id !== user.id) throw error(404, 'Project not found.');
	}
	const revoked = await revokeInvite(getAdminClient(), params.inviteId, params.id);
	return json({ revoked });
};
