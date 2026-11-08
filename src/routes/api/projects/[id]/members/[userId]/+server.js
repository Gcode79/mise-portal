// DELETE /api/projects/[id]/members/[userId] — remove a member.
// Agency-only: the caller must own the project (or be admin). The owning
// agency cannot remove themselves; client_email access is untouched.
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { canRunDestructiveControls, SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { removeMember } from '$lib/invites.js';

export const DELETE = async ({ params, locals }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');
	const role = await getUserRole(locals.supabase, user);
	const admin = getAdminClient();
	const { data: project } = await admin
		.from('projects')
		.select('id, agency_id')
		.eq('id', params.id)
		.maybeSingle();
	if (!project) throw error(404, 'Project not found.');
	// Pass 2 Item 2 remediation (2026-11-07): member removal is a
	// destructive control — owner-only for every role (the B1 shape the
	// invite-revoke route already uses). An admin inside its OWN
	// workspace matches and proceeds; on another studio's project the
	// refusal is the locked support-view reason; non-owner agencies keep
	// the anti-leak 404; other roles keep the agencies-only 403.
	if (!canRunDestructiveControls(user.id, project)) {
		if (role === ROLE_ADMIN) throw error(403, SUPPORT_VIEW_BLOCK_REASON);
		if (role === ROLE_AGENCY) throw error(404, 'Project not found.');
		throw error(403, 'Agencies only.');
	}
	if (params.userId === project.agency_id) throw error(400, 'Cannot remove the owning studio.');

	const removed = await removeMember(admin, params.id, params.userId);
	return json({ removed });
};
