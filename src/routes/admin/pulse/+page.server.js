// GET /admin/pulse — business pulse (W2-7), display-only.
//
// Trials, conversion, and activation, computed from stored inputs
// only (users, projects, project_activities) by src/lib/pulse.js.
// Every metric renders with its printed definition, and a metric
// whose inputs aren't stored shows "not recorded" — the day-1
// activation definition names its own proxy (the first recorded
// vault_upload activity) instead of pretending to a lock timestamp
// nobody stores.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { computePulse, DEFINITIONS } from '$lib/pulse.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ locals }) {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');

	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN], 'Business pulse is admin-only.');

	const admin = getAdminClient();

	const { data: users } = await admin
		.from('users')
		.select('id, email, studio_name, created_at, subscription_status, trial_ends_at, stripe_customer_id')
		.eq('role', 'agency')
		.is('deleted_at', null);
	const { data: projects } = await admin.from('projects').select('id, agency_id, created_at');
	const { data: vaultUploads } = await admin
		.from('project_activities')
		.select('project_id, created_at')
		.eq('action_type', 'vault_upload');

	const pulse = computePulse({
		users: users ?? [],
		projects: projects ?? [],
		vaultUploads: vaultUploads ?? [],
		now: new Date()
	});

	return { pulse, definitions: DEFINITIONS };
}
