// src/lib/messages.js
//
// Phase 30: In-portal messaging — pure logic + DB helpers.
// Pagination: cursor-based (?before=<id>&limit=50).
// Polling: timestamp-based (?since=<iso>).

/** Max message length (matches CHECK constraint). */
export const MAX_MESSAGE_LENGTH = 2000;

/** Default page size for thread fetch. */
export const DEFAULT_LIMIT = 50;

/** Max page size (prevent abuse). */
export const MAX_LIMIT = 100;

/** Poll interval in ms (15 seconds). */
export const POLL_INTERVAL = 15000;

/**
 * Validate a message body. Pure — unit tested.
 * @param {string} body
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateMessageBody(body) {
	const trimmed = String(body ?? '').trim();
	if (!trimmed) return { valid: false, error: 'Message cannot be empty.' };
	if (trimmed.length > MAX_MESSAGE_LENGTH) {
		return { valid: false, error: `Message too long (max ${MAX_MESSAGE_LENGTH} characters).` };
	}
	return { valid: true };
}

/**
 * Parse pagination params from URL search params. Pure — unit tested.
 * @param {URLSearchParams} params
 * @returns {{ before: string | null, since: string | null, limit: number }}
 */
export function parseMessageQuery(params) {
	const before = params.get('before');
	const since = params.get('since');
	let limit = parseInt(params.get('limit') ?? String(DEFAULT_LIMIT), 10);
	if (isNaN(limit) || limit < 1) limit = DEFAULT_LIMIT;
	if (limit > MAX_LIMIT) limit = MAX_LIMIT;
	return { before, since, limit };
}

/**
 * Fetch messages for a project with cursor pagination or polling.
 * @param {any} admin - Supabase client
 * @param {string} projectId
 * @param {{ before?: string | null, since?: string | null, limit?: number }} opts
 * @returns {Promise<Array<any>>} Messages, newest first
 */
export async function getMessages(admin, projectId, { before = null, since = null, limit = DEFAULT_LIMIT } = {}) {
	let query = admin
		.from('project_messages')
		.select('id, project_id, sender_id, sender_role, sender_name, body, created_at')
		.eq('project_id', projectId)
		.order('created_at', { ascending: false })
		.limit(limit);

	// Cursor pagination: messages older than the cursor
	if (before) {
		const { data: cursor } = await admin
			.from('project_messages')
			.select('created_at')
			.eq('id', before)
			.maybeSingle();
		if (cursor) {
			query = query.lt('created_at', cursor.created_at);
		}
	}

	// Polling: messages newer than timestamp
	if (since) {
		query = query.gt('created_at', since);
	}

	const { data, error } = await query;
	if (error) throw new Error(`message fetch failed: ${error.message}`);
	return data ?? [];
}

/**
 * Send a message to a project thread.
 * @param {any} admin - Supabase client
 * @param {object} msg
 * @param {string} msg.projectId
 * @param {string} msg.senderId
 * @param {string} msg.senderRole - 'studio' | 'client'
 * @param {string} msg.senderName
 * @param {string} msg.body
 * @returns {Promise<any>} The inserted message
 */
export async function sendMessage(admin, { projectId, senderId, senderRole, senderName, body }) {
	const { valid, error: validationError } = validateMessageBody(body);
	if (!valid) throw new Error(validationError);

	if (!['studio', 'client'].includes(senderRole)) {
		throw new Error('Invalid sender role.');
	}

	const { data, error } = await admin
		.from('project_messages')
		.insert({
			project_id: projectId,
			sender_id: senderId,
			sender_role: senderRole,
			sender_name: senderName,
			body: String(body).trim()
		})
		.select()
		.single();

	if (error) throw new Error(`message send failed: ${error.message}`);
	return data;
}
