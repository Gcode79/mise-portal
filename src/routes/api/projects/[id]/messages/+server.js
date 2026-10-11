// /api/projects/[id]/messages — GET (list) + POST (send)
// GET: cursor pagination (?before=<id>&limit=50), polling (?since=<timestamp>)
// POST: send a message (authenticated project members only)

import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { loadProjectForUser } from '$lib/vault.js';
import { getMessages, sendMessage, parseMessageQuery, POLL_INTERVAL } from '$lib/messages.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ params, url, locals }) {
	const admin = getAdminClient();

	if (!locals.user?.id) {
		throw error(401, 'Authentication required.');
	}

	// Project access check (studio or client). MUST use the user-scoped client
	// (RLS enforced) — the admin client bypasses RLS and would grant access
	// to any authenticated user who knows the project ID.
	const { project: getProject } = await loadProjectForUser(locals.supabase, locals.user, params.id, admin);
	if (!getProject) {
		throw error(403, 'Access denied.');
	}

	const { before, since, limit } = parseMessageQuery(url.searchParams);

	try {
		const messages = await getMessages(admin, params.id, { before, since, limit });
		// Return chronological (oldest first) for UI rendering
		// Polling (?since) returns newest first — reverse for consistency
		const ordered = since ? [...messages].reverse() : [...messages].reverse();
		return json({ messages: ordered, pollInterval: POLL_INTERVAL });
	} catch (e) {
		throw error(500, /** @type {Error} */ (e).message);
	}
}

/** @type {import('./$types').RequestHandler} */
export async function POST({ params, request, locals }) {
	const admin = getAdminClient();

	if (!locals.user?.id) {
		throw error(401, 'Authentication required.');
	}

	// Project access check. MUST use the user-scoped client (RLS enforced) —
	// the admin client bypasses RLS and would grant access to any
	// authenticated user who knows the project ID.
	const { project } = await loadProjectForUser(locals.supabase, locals.user, params.id, admin);
	if (!project) {
		throw error(403, 'Access denied.');
	}

	let body;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Invalid JSON body.');
	}

	const { body: messageBody } = body;
	if (!messageBody?.trim()) {
		throw error(400, 'Message body is required.');
	}

	// Determine sender role from project access
	// Studio owner = agency_id matches, otherwise client
	const isStudio = project.agency_id === locals.user.id;
	const senderRole = isStudio ? 'studio' : 'client';
	const senderName = isStudio
		? (project.agency_name ?? 'Studio')
		: (locals.user.email?.split('@')[0] ?? 'Client');

	try {
		const message = await sendMessage(admin, {
			projectId: params.id,
			senderId: locals.user.id,
			senderRole,
			senderName,
			body: messageBody
		});
		return json({ message }, { status: 201 });
	} catch (e) {
		throw error(400, /** @type {Error} */ (e).message);
	}
}
