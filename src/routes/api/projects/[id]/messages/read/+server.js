// /api/projects/[id]/messages/read — POST: record read receipts
// Body: { up_to: <ISO timestamp> }
// Records one receipt per message from the OTHER side at or before up_to.
// Idempotent: re-reads are no-ops. Both roles (studio + client).

import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { loadProjectForUser, canAccessProject } from '$lib/vault.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { recordThreadRead } from '$lib/messages.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ params, request, locals }) {
	const admin = getAdminClient();

	if (!locals.user?.id) {
		throw error(401, 'Authentication required.');
	}

	// Project access check (studio or client) — USER-scoped client,
	// result checked (the admin-client version never denied anyone;
	// PR #76).
	const { project } = await loadProjectForUser(locals.supabase, locals.user, params.id);
	if (!project) {
		throw error(403, 'Access denied.');
	}

	// Pass 2 Item 2 remediation (2026-11-07): read receipts are writes —
	// the verdict decides, and support sessions never authorize writes.
	const access = await canAccessProject(locals.supabase, locals.user, project);
	if (!access.allowed) {
		throw error(403, 'Access denied.');
	}
	if (access.supportView) {
		throw error(403, SUPPORT_VIEW_BLOCK_REASON);
	}

	let body;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Invalid JSON body.');
	}

	const upTo = body?.up_to;
	if (!upTo || isNaN(Date.parse(upTo))) {
		throw error(400, 'up_to timestamp is required.');
	}

	try {
		const recorded = await recordThreadRead(admin, {
			projectId: params.id,
			readerId: locals.user.id,
			upTo
		});
		return json({ recorded });
	} catch (e) {
		throw error(500, /** @type {Error} */ (e).message);
	}
}
