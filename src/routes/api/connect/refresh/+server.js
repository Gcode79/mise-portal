// GET /api/connect/refresh
// Stripe redirects here when an onboarding link expired or was abandoned.
// We mint a fresh link and send the studio straight back into onboarding.
import { errorText } from '../../../../lib/log.js';
import { redirect, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getConnectState, ensureConnectAccount, createOnboardingLink } from '$lib/connect.js';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals, url }) => {
	if (!locals.user) throw redirect(303, '/login');
	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Connect onboarding is for agency accounts.');

	const admin = getAdminClient();
	const agency = await getConnectState(admin, locals.user.id);
	if (!agency) throw error(404, 'Account not found.');

	try {
		const accountId = await ensureConnectAccount({ admin, agency });
		const link = await createOnboardingLink(accountId, url.origin);
		throw redirect(303, link.url);
	} catch (err) {
		console.error('connect refresh failed:', errorText(err));
		throw redirect(303, '/settings?connect=error');
	}
};
