// POST /api/quickbooks/disconnect
// Revokes the grant at Intuit and deletes the local token row. POST only, so a
// stray link or prefetch cannot silently unlink a studio's books.
import { error, json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_QUICKBOOKS_SYNC } from '$lib/features.js';
import { revokeIntuitTokens } from '$lib/quickbooks.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ locals }) => {
	if (!locals.user) throw error(401, 'Not signed in.');
	if (!(await isFeatureEnabled(FLAG_QUICKBOOKS_SYNC))) {
		throw error(404, 'QuickBooks sync is not available.');
	}

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'QuickBooks sync is for studio accounts.');

	const admin = getAdminClient();
	// Read the token directly — the shared helper's row projection is for UI use.
	const { data } = await admin
		.from('quickbooks_connections')
		.select('refresh_token')
		.eq('user_id', locals.user.id)
		.maybeSingle();

	const { env } = serverEnv();
	if (data?.refresh_token && env.INTUIT_CLIENT_ID && env.INTUIT_CLIENT_SECRET) {
		try {
			await revokeIntuitTokens(
				{ clientId: env.INTUIT_CLIENT_ID, clientSecret: env.INTUIT_CLIENT_SECRET },
				data.refresh_token
			);
		} catch (e) {
			console.error('quickbooks revoke failed (local tokens still cleared):', /** @type {any} */ (e)?.message);
		}
	}

	// Clear locally regardless: an unusable token is worse than none.
	const { error: delErr } = await admin
		.from('quickbooks_connections')
		.delete()
		.eq('user_id', locals.user.id);
	if (delErr) throw error(500, 'Could not disconnect QuickBooks. Please try again.');

	return json({ ok: true, hadConnection: !!data });
};