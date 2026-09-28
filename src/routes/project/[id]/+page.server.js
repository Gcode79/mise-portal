// src/routes/project/[id]/+page.server.js
import { error, fail } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject } from '$lib/vault.js';

/**
 * Entitlement for this project is decided by canAccessProject() in
 * $lib/vault.js, which is now the single source of truth shared with
 * dashboard/[id] and the vault routes. The rule it encodes:
 *
 *   admin     -> always
 *   agency    -> only the owning agency (project.agency_id === user.id)
 *   client    -> only when their email matches project.client_email
 *   otherwise -> denied
 *
 * The role gate on the client_email branch is load-bearing: without it, any
 * authenticated user whose address happened to be recorded as a project's
 * client_email would be let in, including an agency or admin that does not own
 * the project.
 *
 * This is deliberately in code as well as in RLS: RLS is the backstop, and a
 * route that trusts it alone is one policy regression away from an IDOR.
 */

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ params, cookies, locals }) => {
	// Auth is enforced by src/hooks.server.js before this runs.
	const supabase = getSupabase(cookies);

	const { data: project, error: projectError } = await supabase
		.from('projects')
		.select('*')
		.eq('id', params.id)
		.single();

	// Not-found keeps its original soft-fail contract. RLS already hides other
	// tenants' rows from this user-scoped client, so this branch means the id
	// does not exist rather than that it belongs to someone else.
	if (projectError || !project) {
		return { project: null, deliverable: null, vaultFiles: [], error: 'Project not found.' };
	}

	// Defence in depth: RLS already scopes this select, but the route checks
	// entitlement itself so a policy regression cannot expose other tenants.
	const access = await canAccessProject(supabase, locals.user, project);
	if (!access.allowed) {
		throw error(403, 'You do not have access to this project.');
	}

	const { data: deliverable } = await supabase
		.from('deliverables')
		.select('*')
		.eq('project_id', project.id)
		// In this MVP, we grab the most recent pending deliverable
		.eq('status', 'pending_approval')
		.order('created_at', { ascending: false })
		.limit(1)
		.single();

	// Vault entries for this project. METADATA ONLY - never the bytes, never a
	// URL. A locked file is listed so the client can see it is coming, but the
	// byte route at /vault/[projectId]/f/[fileId] refuses them until released.
	// The admin client is used here because the studio (not the client) needs to
	// see locked rows too, which the per-user RLS policy would otherwise hide.
	const { data: vaultRows } = await getAdminClient()
		.from('project_files')
		.select('id, file_name, file_size, content_type, preview_kind, released_at, created_at')
		.eq('project_id', project.id)
		.eq('is_vault', true)
		.order('created_at', { ascending: false });

	// It's okay if there's no pending deliverable; the UI handles it.
	return {
		project,
		deliverable: deliverable || null,
		vaultFiles: vaultRows || [],
		vaultRole: access.role
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	approve: async ({ request, params, platform, cookies, locals }) => {
		const supabase = getSupabase(cookies);
		const formData = await request.formData();
		const deliverableId = formData.get('deliverable_id');

		if (!deliverableId || typeof deliverableId !== 'string') {
			return fail(400, { error: 'Missing deliverable ID' });
		}

		// The route lives under /project/[id], so the project in scope comes from
		// the URL rather than from form data. Check entitlement on it before
		// touching any deliverable.
		const { data: project, error: projectError } = await supabase
			.from('projects')
			.select('*')
			.eq('id', params.id)
			.single();

		if (projectError || !project) {
			return fail(404, { error: 'Project not found or access denied.' });
		}
		if (!(await canAccessProject(supabase, locals.user, project)).allowed) {
			return fail(403, { error: 'You do not have access to this project.' });
		}

		// 1. Update the deliverable status, scoped to BOTH the deliverable id and
		//    the entitled project. A deliverable id from another tenant matches
		//    no row here and is rejected below, so the update cannot reach
		//    outside this project.
		const { data: deliverable, error } = await supabase
			.from('deliverables')
			.update({ status: 'approved' })
			.eq('id', deliverableId)
			.eq('project_id', project.id)
			.select('*')
			.single();

		if (error || !deliverable) {
			console.error('DB Update Error:', error);
			return fail(500, { error: 'Failed to approve deliverable.' });
		}

		// 2. Construct the "Fat Payload" for OpenCode & Zapier
		const eventPayload = {
			event_id: `evt_${crypto.randomUUID()}`,
			type: 'deliverable.approved',
			// Use the current environment time to log when it happened
			occurred_at: new Date().toISOString(),
			data: deliverable,
			previous_attributes: {
				status: 'pending_approval'
			}
		};

		// 3. Drop the payload into the Cloudflare Queue asynchronously
		if (platform?.env?.PORTAL_EVENTS_QUEUE) {
			try {
				await platform.env.PORTAL_EVENTS_QUEUE.send(eventPayload);
			} catch (queueError) {
				console.error('Queue delivery failed:', queueError);
				// We log the error but don't fail the client's approval action
			}
		} else {
			console.warn('CRITICAL: PORTAL_EVENTS_QUEUE binding is missing. Webhooks will not fire.');
		}

		return { success: true, deliverableId };
	}
};
