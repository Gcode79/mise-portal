// POST /api/drive/disconnect
// Revokes the grant at Google and deletes the local token row. POST only, so a
// stray link or prefetch cannot silently unpair someone's Drive.
import { error, json } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_DRIVE_IMPORT } from '$lib/features.js';
import { revokeAndDelete } from '$lib/googleDrive.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ locals }) => {
	if (!locals.user) throw error(401, 'Not signed in.');
	if (!(await isFeatureEnabled(FLAG_DRIVE_IMPORT))) {
		throw error(404, 'Drive import is not available.');
	}

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Drive import is for studio accounts.');

	try {
		const { hadConnection } = await revokeAndDelete(getAdminClient(), locals.user.id);
		return json({ ok: true, hadConnection });
	} catch (e) {
		console.error('drive disconnect failed:', /** @type {any} */ (e)?.message);
		throw error(500, 'Could not disconnect Google Drive. Please try again.');
	}
};