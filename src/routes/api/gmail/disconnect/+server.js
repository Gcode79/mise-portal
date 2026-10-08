// POST /api/gmail/disconnect
// Revokes the grant at Google and deletes the local token row, so the studio
// falls back to the system mailbox on the very next email. POST only, so a
// stray link or prefetch cannot silently unpair someone's Gmail.
import { error, json } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_GMAIL_SEND } from '$lib/features.js';
import { revokeAndDelete, GMAIL_TABLE } from '$lib/googleDrive.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ locals }) => {
	if (!locals.user) throw error(401, 'Not signed in.');
	if (!(await isFeatureEnabled(FLAG_GMAIL_SEND))) {
		throw error(404, 'Gmail sending is not available.');
	}

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Gmail sending is for studio accounts.');

	try {
		const { hadConnection } = await revokeAndDelete(
			getAdminClient(),
			locals.user.id,
			GMAIL_TABLE
		);
		return json({ ok: true, hadConnection });
	} catch (e) {
		console.error('gmail disconnect failed:', /** @type {any} */ (e)?.message);
		throw error(500, 'Could not disconnect Gmail. Please try again.');
	}
};