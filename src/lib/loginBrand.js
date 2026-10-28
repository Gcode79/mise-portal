// src/lib/loginBrand.js
// Sign-in wall branding from the journey context (audit M-5, 2026-10-27).
//
// The login page already brands itself for a verified custom-domain
// tenant (locals.tenant), but custom domains are roadmap-only — so on
// the canonical host a White-Label studio's client met full Mise
// branding at the wall. This resolver carries the studio's identity
// through the two contexts that funnel a client to /login:
//
//   next=/invite/<token>   → invite → project → owning studio
//   next=/project/<id>     → project → owning studio
//
// Branding applies ONLY under the product's own suppression rule — the
// studio is on the White-Label plan AND its hide-Mise-branding toggle is
// on (the same rule src/lib/whiteLabel.js enforces everywhere else). A
// non-White-Label studio's client correctly sees Mise. Best-effort by
// design: any failure resolves to the default Mise brand, never an error.

import { getInviteByToken, isInviteUsable } from '$lib/invites.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @param {any} admin service-role Supabase client
 * @param {string | null} next the already-validated post-login destination
 * @returns {Promise<{ brandName: string | null, brandLogoUrl: string | null }>}
 */
export async function resolveContextBrand(admin, next) {
	const none = { brandName: null, brandLogoUrl: null };
	if (!admin || !next) return none;
	try {
		let projectId = null;
		const projectMatch = /^\/project\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(next);
		const inviteMatch = /^\/invite\/([^/?#]+)/.exec(next);
		if (projectMatch && UUID.test(projectMatch[1])) {
			projectId = projectMatch[1];
		} else if (inviteMatch) {
			const invite = await getInviteByToken(admin, decodeURIComponent(inviteMatch[1]));
			if (!invite || !isInviteUsable(invite)) return none;
			projectId = invite.project_id;
		}
		if (!projectId) return none;

		const { data: project } = await admin
			.from('projects')
			.select('agency_id, logo_url')
			.eq('id', projectId)
			.maybeSingle();
		if (!project?.agency_id) return none;

		const { data: agency } = await admin
			.from('users')
			.select('studio_name, hide_mise_branding, plan')
			.eq('id', project.agency_id)
			.maybeSingle();
		const whiteLabel = agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
		if (!whiteLabel || !agency?.studio_name) return none;

		return { brandName: agency.studio_name, brandLogoUrl: project.logo_url || null };
	} catch (e) {
		console.error('login brand lookup failed:', /** @type {any} */ (e)?.message);
		return none;
	}
}
