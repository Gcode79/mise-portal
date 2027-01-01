// POST /api/connect/onboard
// Agency-only. Ensures a Connect Express account exists, then returns a
// fresh onboarding link URL. The client redirects the browser there.
import { errorText } from '../../../../lib/log.js';
import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getConnectState, ensureConnectAccount, createOnboardingLink } from '$lib/connect.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ locals, url }) => {
	if (!locals.user) throw error(401, 'Not signed in.');
	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Connect onboarding is for agency accounts.');

	const admin = getAdminClient();
	const agency = await getConnectState(admin, locals.user.id);
	if (!agency) throw error(404, 'Account not found.');

	try {
		const accountId = await ensureConnectAccount({ admin, agency });
		const link = await createOnboardingLink(accountId, url.origin);
		return json({ url: link.url });
	} catch (err) {
		console.error('connect onboard failed:', errorText(err));
		throw error(500, 'Could not start Stripe onboarding. Please try again.');
	}
};
