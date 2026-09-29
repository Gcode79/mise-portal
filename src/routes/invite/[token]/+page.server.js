// src/routes/invite/[token]/+page.server.js
//
// Magic invite landing: GET /invite/<token>.
// The pre-auth page reveals ONLY the project name — never files, amounts,
// or other members. Joining requires a signed-in user; the token alone
// grants nothing.
import { redirect } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getInviteByToken, acceptInvite, isInviteUsable } from '$lib/invites.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ params, locals }) => {
	const admin = getAdminClient();
	let invite = null;
	try {
		invite = await getInviteByToken(admin, params.token);
	} catch (e) {
		console.error('invite lookup failed:', e);
	}

	if (!invite || !isInviteUsable(invite)) {
		return { valid: false, projectName: null, signedIn: !!locals.user };
	}

	const { data: project } = await admin
		.from('projects')
		.select('id, project_name')
		.eq('id', invite.project_id)
		.maybeSingle();

	if (!project) return { valid: false, projectName: null, signedIn: !!locals.user };

	return {
		valid: true,
		projectName: project.project_name,
		projectId: project.id,
		signedIn: !!locals.user,
		loginHref: `/login?redirect=${encodeURIComponent(`/invite/${params.token}`)}`
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	accept: async ({ params, locals }) => {
		const user = locals.user;
		if (!user) throw redirect(303, `/login?redirect=${encodeURIComponent(`/invite/${params.token}`)}`);

		const admin = getAdminClient();
		const invite = await getInviteByToken(admin, params.token);
		if (!invite || !isInviteUsable(invite)) {
			return { valid: false, error: 'This invite link is no longer valid.' };
		}

		try {
			await acceptInvite(admin, invite, user);
		} catch (e) {
			console.error('invite accept failed:', e);
			return { valid: true, error: e instanceof Error ? e.message : 'Could not join the project.' };
		}

		throw redirect(303, `/project/${invite.project_id}`);
	}
};
