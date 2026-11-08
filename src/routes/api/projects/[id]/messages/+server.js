// /api/projects/[id]/messages — GET (list) + POST (send)
// GET: cursor pagination (?before=<id>&limit=50), polling (?since=<timestamp>)
// POST: send a message (authenticated project members only)

import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { loadProjectForUser, canAccessProject } from '$lib/vault.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { getMessages, sendMessage, parseMessageQuery, POLL_INTERVAL } from '$lib/messages.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ params, url, locals }) {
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

	// Pass 2 Item 2 remediation (2026-11-07): the loader is not the
	// entitlement — the canAccessProject verdict decides. A support-view
	// admin (opt-in + live session) reads; everyone the verdict refuses
	// is refused here too.
	const access = await canAccessProject(locals.supabase, locals.user, project);
	if (!access.allowed) {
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

	// Project access check — USER-scoped client, result checked (PR #76).
	const { project } = await loadProjectForUser(locals.supabase, locals.user, params.id);
	if (!project) {
		throw error(403, 'Access denied.');
	}

	// Pass 2 Item 2 remediation (2026-11-07): posting is a write — the
	// verdict must allow it and support sessions never authorize writes.
	// A cross-studio admin is refused here regardless of session state,
	// which also closes the sender-attribution defect: the 'client'
	// sender role below can now only be reached by an actual client leg.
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
