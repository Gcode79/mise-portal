// src/routes/invite/[token]/+page.server.js
//
// Magic invite landing: GET /invite/<token>.
// The pre-auth page reveals ONLY the project name — never files, amounts,
// or other members. Joining requires a signed-in user; the token alone
// grants nothing.
import { redirect } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getInviteByToken, acceptInvite, isInviteUsable } from '$lib/invites.js';
import { isFeatureEnabled, FLAG_UI_MIRROR } from '$lib/features.js';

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
		.select('id, project_name, agency_id, brand_color')
		.eq('id', invite.project_id)
		.maybeSingle();

	if (!project) return { valid: false, projectName: null, signedIn: !!locals.user };

	// White-label: the invite landing is client-facing — resolve the studio's
	// brand so no Mise copy leaks when the toggle is on.
	let whiteLabel = false;
	let studioName = null;
	try {
		const { data: agency } = await admin
			.from('users')
			.select('studio_name, hide_mise_branding, plan')
			.eq('id', project.agency_id)
			.maybeSingle();
		whiteLabel = agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
		studioName = agency?.studio_name || null;
	} catch (e) {
		console.error('invite brand lookup failed:', /** @type {any} */ (e)?.message);
	}

	return {
		valid: true,
		projectName: project.project_name,
		projectId: project.id,
		signedIn: !!locals.user,
		whiteLabel,
		studioName,
		// C1: the project's brand color + the mirror flag, so the landing
		// can speak the client portal's visual language (brand accent,
		// Inter headings) when the mirror is on.
		brandColor: project.brand_color || null,
		uiMirror: await isFeatureEnabled(FLAG_UI_MIRROR),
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
