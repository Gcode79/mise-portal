// src/routes/project/[id]/+page.server.js
import { fail } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ params, cookies }) => {
	// Auth is enforced by src/hooks.server.js before this runs.
	const { data: project, error: projectError } = await getSupabase(cookies)
		.from('projects')
		.select('*')
		.eq('id', params.id)
		.single();

	if (projectError) {
		return { project: null, deliverable: null, error: 'Project not found.' };
	}

	const { data: deliverable } = await getSupabase(cookies)
		.from('deliverables')
		.select('*')
		.eq('project_id', project.id)
		// In this MVP, we grab the most recent pending deliverable
		.eq('status', 'pending_approval')
		.order('created_at', { ascending: false })
		.limit(1)
		.single();

	// It's okay if there's no pending deliverable; the UI handles it.
	return {
		project,
		deliverable: deliverable || null
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	approve: async ({ request, platform, cookies }) => {
		const formData = await request.formData();
		const deliverableId = formData.get('deliverable_id');

		if (!deliverableId || typeof deliverableId !== 'string') {
			return fail(400, { error: 'Missing deliverable ID' });
		}

		// 1. Update the deliverable status in the database
		const { data: deliverable, error } = await getSupabase(cookies)
			.from('deliverables')
			.update({ status: 'approved' })
			.eq('id', deliverableId)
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