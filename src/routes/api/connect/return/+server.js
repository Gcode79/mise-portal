// GET /api/connect/return
// Stripe redirects here after the studio finishes (or abandons) Express
// onboarding. We re-read the live account state and persist the onboarded
// flag, then send the studio back to settings.
import { errorText } from '../../../../lib/log.js';
import { redirect, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getConnectState, refreshOnboardedFlag } from '$lib/connect.js';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals }) => {
	if (!locals.user) throw redirect(303, '/login');
	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Connect onboarding is for agency accounts.');

	const admin = getAdminClient();
	const agency = await getConnectState(admin, locals.user.id);

	if (agency?.stripe_connect_account_id) {
		try {
			await refreshOnboardedFlag({
				admin,
				agencyId: agency.id,
				accountId: agency.stripe_connect_account_id
			});
		} catch (err) {
			console.error('connect return refresh failed:', errorText(err));
		}
	}

	throw redirect(303, '/settings?connect=returned');
};
