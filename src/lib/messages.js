import { errorText } from './log.js';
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
	if (error) { console.error('message fetch failed:', errorText(error)); throw new Error('message fetch failed.'); }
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

	if (error) { console.error('message send failed:', errorText(error)); throw new Error('message send failed.'); }
	return data;
}

/**
 * Record read receipts for a thread: one row per message from the OTHER side
 * that the reader has seen (created_at <= upTo). Idempotent — re-reads are
 * no-ops via the unique (message_id, reader_id) constraint.
 * @param {any} admin - Supabase client (service_role)
 * @param {object} opts
 * @param {string} opts.projectId
 * @param {string} opts.readerId
 * @param {string} opts.upTo - ISO timestamp; receipts recorded for messages at or before this
 * @returns {Promise<number>} New receipts recorded
 */
export async function recordThreadRead(admin, { projectId, readerId, upTo }) {
	if (!upTo || isNaN(Date.parse(upTo))) return 0;

	// Candidate messages: the other side's, seen by the reader
	const { data: msgs, error: fetchError } = await admin
		.from('project_messages')
		.select('id')
		.eq('project_id', projectId)
		.neq('sender_id', readerId)
		.lte('created_at', upTo);
	if (fetchError) { console.error('read-receipt fetch failed:', errorText(fetchError)); throw new Error('read-receipt fetch failed.'); }
	if (!msgs?.length) return 0;

	const rows = msgs.map((/** @type {{ id: string }} */ m) => ({
		message_id: m.id,
		project_id: projectId,
		reader_id: readerId
	}));
	const { data, error } = await admin
		.from('project_message_reads')
		.upsert(rows, { onConflict: 'message_id,reader_id', ignoreDuplicates: true })
		.select('id');
	if (error) { console.error('read-receipt write failed:', errorText(error)); throw new Error('read-receipt write failed.'); }
	return data?.length ?? 0;
}

/**
 * Fetch the full thread with read receipts for transcript export.
 * read_at = when the OTHER side (not the sender) first opened the thread
 * and saw the message; null if unread.
 * @param {any} admin - Supabase client (service_role)
 * @param {string} projectId
 * @returns {Promise<Array<any>>} Messages, oldest first, each with read_at
 */
export async function getTranscript(admin, projectId) {
	const { data: msgs, error: msgError } = await admin
		.from('project_messages')
		.select('id, sender_id, sender_role, sender_name, body, created_at')
		.eq('project_id', projectId)
		.order('created_at', { ascending: true });
	if (msgError) { console.error('transcript fetch failed:', errorText(msgError)); throw new Error('transcript fetch failed.'); }
	if (!msgs?.length) return [];

	const { data: reads, error: readError } = await admin
		.from('project_message_reads')
		.select('message_id, reader_id, read_at')
		.eq('project_id', projectId);
	if (readError) { console.error('receipt fetch failed:', errorText(readError)); throw new Error('receipt fetch failed.'); }

	const byMessage = new Map();
	for (const r of reads ?? []) {
		if (!byMessage.has(r.message_id)) byMessage.set(r.message_id, []);
		byMessage.get(r.message_id).push(r);
	}
	return msgs.map((/** @type {{ id: string, sender_id: string, sender_role: string, sender_name: string, body: string, created_at: string }} */ m) => {
		const receipts = (byMessage.get(m.id) ?? []).filter(
			(/** @type {{ reader_id: string, read_at: string }} */ r) => r.reader_id !== m.sender_id
		);
		const readAt = receipts.length
			? receipts.map((/** @type {{ read_at: string }} */ r) => r.read_at).sort()[0]
			: null;
		return { ...m, read_at: readAt };
	});
}

/**
 * CSV-escape one field (RFC 4180) + spreadsheet formula-injection
 * guard. This is the ONE shared cell escaper for every CSV download
 * (transcript here, tax export via taxExport.js): fields containing
 * comma/quote/newline are quoted with internal quotes doubled, and
 * text starting with = + - @ (or tab/CR) gets a leading single quote,
 * which Excel/Sheets treat as a text marker — a client-supplied
 * message body can never execute as a formula in the studio's
 * spreadsheet. Pure — unit tested (tests/transcript.test.mjs).
 * @param {any} value
 * @returns {string}
 */
export function csvField(value) {
	let s = value == null ? '' : String(value);
	if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
	if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
	return s;
}

/**
 * Build the transcript CSV. Pure — unit tested.
 * Columns: sent_at_utc | sender_role | sender_name | sender_email | message | read_at_utc
 * read_at_utc is when the other side saw the message (blank = unread).
 * @param {Array<any>} rows - from getTranscript(), each with sender_email attached
 * @returns {string} CSV text with BOM (Excel opens it correctly)
 */
export function buildTranscriptCsv(rows) {
	const header = ['sent_at_utc', 'sender_role', 'sender_name', 'sender_email', 'message', 'read_at_utc'];
	const lines = [header.join(',')];
	for (const r of rows) {
		lines.push(
			[
				csvField(r.created_at),
				csvField(r.sender_role),
				csvField(r.sender_name),
				csvField(r.sender_email ?? ''),
				csvField(r.body),
				csvField(r.read_at ?? '')
			].join(',')
		);
	}
	return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/**
 * Sanitize a project name into a filename slug. Pure — unit tested.
 * @param {any} name
 * @returns {string}
 */
export function transcriptSlug(name) {
	return (
		String(name ?? 'project')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 60) || 'project'
	);
}

/**
 * Build the transcript download filename. Pure — unit tested.
 * @param {any} projectName
 * @param {Date} [date]
 * @returns {string}
 */
export function transcriptFilename(projectName, date = new Date()) {
	const ymd = date.toISOString().slice(0, 10);
	return `transcript-${transcriptSlug(projectName)}-${ymd}.csv`;
}
