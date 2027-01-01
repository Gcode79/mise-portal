// POST /api/projects/[id]/invites — create a magic invite link.
// GET  /api/projects/[id]/invites — list the project's invites.
//
// Agency-only: the caller must own the project (or be admin).
import { errorText } from '../../../../../lib/log.js';
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { canAccessProject, canWriteProject } from '$lib/vault.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { createInvite, listInvites } from '$lib/invites.js';
import { studioWriteAccess, loadSubscriptionProfile } from '$lib/subscription.js';

// Pass 2 Item 2 remediation (2026-11-07): the gate is the canAccessProject
// verdict, not a hand-rolled role test. Reads: an allowed studio-side
// verdict (the owning agency, the admin's own workspace, or an admin in a
// live support view — opt-in + session, read-only). Writes: canWriteProject
// — support sessions never authorize writes, so a support-view admin is
// refused here even with a live session.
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
	await projectGate(locals, params.id, false);
	const invites = await listInvites(getAdminClient(), params.id);
	// Never expose token hashes to the studio UI — they are useless there
	// (the raw token is unrecoverable) and should not travel unnecessarily.
	return json({
		invites: invites.map((i) => ({
			id: i.id,
			expires_at: i.expires_at,
			revoked_at: i.revoked_at,
			max_uses: i.max_uses,
			uses: i.uses,
			created_at: i.created_at
		}))
	});
};

export const POST = async ({ params, locals, request, url }) => {
	await projectGate(locals, params.id, true);

	// Subscription gate: a studio past grace can't invite new clients.
	{
		const role = await getUserRole(locals.supabase, locals.user);
		const profile = await loadSubscriptionProfile(locals.supabase, /** @type {any} */ (locals.user).id);
		const access = studioWriteAccess({
			role,
			subscription_status: profile?.subscription_status,
			subscription_past_due_since: profile?.subscription_past_due_since,
				trial_ends_at: profile?.trial_ends_at
		});
		if (!access.allowed) throw error(403, access.message ?? 'Not allowed');
	}
	let /** @type {{ maxUses?: unknown, ttlDays?: unknown }} */ body = {};
	try {
		body = await request.json();
	} catch {
		/* defaults */
	}
	const maxUsesRaw = Number(body.maxUses);
	const maxUses = Number.isInteger(maxUsesRaw) && maxUsesRaw >= 1 && maxUsesRaw <= 50 ? maxUsesRaw : 5;
	const ttlDaysRaw = Number(body.ttlDays);
	const ttlDays = Number.isInteger(ttlDaysRaw) && ttlDaysRaw >= 1 && ttlDaysRaw <= 90 ? ttlDaysRaw : 14;

	try {
		const { invite, token } = await createInvite(getAdminClient(), {
			projectId: params.id,
			createdBy: /** @type {string} */ (locals.user?.id),
			maxUses,
			ttlDays
		});
		return json({
			invite: {
				id: invite.id,
				expires_at: invite.expires_at,
				max_uses: invite.max_uses,
				uses: invite.uses
			},
			// The raw token is returned ONCE. It is never stored and cannot
			// be recovered — the studio must copy the link now.
			url: `${url.origin}/invite/${token}`
		});
	} catch (e) {
		console.error('invite create failed:', errorText(e));
		throw error(500, 'Could not create invite.');
	}
};
