// src/lib/messageDigest.js
//
// Phase 30.5: transactional email digests for in-portal messaging.
// Pure grouping + content builders (unit tested). The sweep route
// (src/routes/api/cron/message-digest/+server.js) handles auth,
// DB access, and sending.

/** Digest delay: only messages older than this are eligible for a digest. */
export const DIGEST_DELAY_MS = 5 * 60 * 1000;

/**
 * Group unnotified messages by project. Pure.
 * @param {Array<{ id: string, project_id: string, sender_role: string, created_at: string }>} messages
 * @returns {Map<string, Array<any>>} project_id -> messages
 */
export function groupMessagesByProject(messages) {
	const grouped = new Map();
	for (const m of messages ?? []) {
		if (!m?.project_id) continue;
		if (!grouped.has(m.project_id)) grouped.set(m.project_id, []);
		grouped.get(m.project_id).push(m);
	}
	return grouped;
}

/**
 * For one project's unnotified messages, decide who gets a digest.
 * Studio-authored messages -> the client. Client-authored -> the studio.
 * Mixed threads notify both sides, each about the other's messages.
 * Pure.
 * @param {Array<{ sender_role: string }>} messages
 * @returns {{ notifyClient: boolean, notifyStudio: boolean, studioMessageCount: number, clientMessageCount: number }}
 */
export function resolveDigestRecipients(messages) {
	let studioMessageCount = 0;
	let clientMessageCount = 0;
	for (const m of messages ?? []) {
		if (m?.sender_role === 'studio') studioMessageCount += 1;
		else if (m?.sender_role === 'client') clientMessageCount += 1;
	}
	return {
		notifyClient: studioMessageCount > 0,
		notifyStudio: clientMessageCount > 0,
		studioMessageCount,
		clientMessageCount
	};
}

/**
 * Build the digest email. The message body text is NEVER included —
 * the recipient must log in to read it. Pure.
 * @param {{ projectName: string | null, projectId: string, count: number, baseUrl: string }} args
 * @returns {{ subject: string, body: string }}
 */
export function buildDigestEmail({ projectName, projectId, count, baseUrl }) {
	const name = projectName || 'your project';
	const subject = `New messages regarding ${name}`;
	const body =
		`You have ${count} new message${count === 1 ? '' : 's'}. ` +
		`Log in to your portal to view and reply:\n${baseUrl}/project/${projectId}`;
	return { subject, body };
}
