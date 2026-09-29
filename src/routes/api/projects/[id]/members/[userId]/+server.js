// DELETE /api/projects/[id]/members/[userId] — remove a member.
// Agency-only: the caller must own the project (or be admin). The owning
// agency cannot remove themselves; client_email access is untouched.
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { removeMember } from '$lib/invites.js';

export const DELETE = async ({ params, locals }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');
	const role = await getUserRole(locals.supabase, user);
	if (role !== ROLE_ADMIN && role !== ROLE_AGENCY) throw error(403, 'Agencies only.');
	const admin = getAdminClient();
	const { data: project } = await admin
		.from('projects')
		.select('id, agency_id')
		.eq('id', params.id)
		.maybeSingle();
	if (!project) throw error(404, 'Project not found.');
	if (role === ROLE_AGENCY && project.agency_id !== user.id) throw error(404, 'Project not found.');
	if (params.userId === project.agency_id) throw error(400, 'Cannot remove the owning studio.');

	const removed = await removeMember(admin, params.id, params.userId);
	return json({ removed });
};
