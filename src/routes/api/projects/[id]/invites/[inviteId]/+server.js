// DELETE /api/projects/[id]/invites/[inviteId] — revoke an invite link.
// Agency-only: the caller must own the project (or be admin).
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN } from '$lib/roles.js';
import { canRunDestructiveControls, SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { revokeInvite } from '$lib/invites.js';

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
	// B1 (2026-10-29): revoke is owner-only — agency match for every role.
	// An admin revoking inside its OWN workspace matches and proceeds; on
	// another studio's project the refusal is the locked support-view
	// reason (visible to the caller, never silent). Non-owner agencies keep
	// the anti-leak 404.
	if (!canRunDestructiveControls(user.id, project)) {
		if (role === ROLE_ADMIN) throw error(403, SUPPORT_VIEW_BLOCK_REASON);
		throw error(404, 'Project not found.');
	}
	const revoked = await revokeInvite(admin, params.inviteId, params.id);
	return json({ revoked });
};
