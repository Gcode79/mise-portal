// /api/projects/[id]/transcript — GET: download the message thread as CSV
// Both sides (studio + client). The transcript is the denial-proof record:
// every message with its sender, timestamp, and when the other side read it.
// Edge-safe: threads are small, CSV is built as a plain string (no PDFs on Workers).

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { loadProjectForUser, canAccessProject } from '$lib/vault.js';
import { getTranscript, buildTranscriptCsv, transcriptFilename } from '$lib/messages.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ params, locals }) {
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

	// Pass 2 Item 2 remediation (2026-11-07): the verdict decides reads;
	// a support-view admin (opt-in + live session) may read the transcript.
	const access = await canAccessProject(locals.supabase, locals.user, project);
	if (!access.allowed) {
		throw error(403, 'Access denied.');
	}

	try {
		const rows = await getTranscript(admin, params.id);

		// Sender emails: server-side only (the studio already knows the client email)
		const senderIds = [...new Set(rows.map((r) => r.sender_id))];
		/** @type {Record<string, string>} */
		const emails = {};
		for (const sid of senderIds) {
			try {
				const { data } = await admin.auth.admin.getUserById(sid);
				emails[sid] = data?.user?.email ?? '';
			} catch {
				emails[sid] = '';
			}
		}
		const withEmails = rows.map((r) => ({ ...r, sender_email: emails[r.sender_id] ?? '' }));

		const csv = buildTranscriptCsv(withEmails);
		const filename = transcriptFilename(project?.project_name ?? 'project');

		return new Response(csv, {
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': `attachment; filename="${filename}"`
			}
		});
	} catch (e) {
		throw error(500, /** @type {Error} */ (e).message);
	}
}
