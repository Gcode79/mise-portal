// src/lib/gmail.js
// Gmail sending — SERVER ONLY.
//
// Builds a minimal RFC 2822 message and hands it to Gmail's messages.send.
// Because the token is scoped gmail.send, the API delivers mail FROM the
// connected studio address; we cannot spoof a From and we cannot read their
// mailbox.
//
// This module is imported by email.js, which is server-only. It must never be
// reachable from a client entry point (see the leak note in features.js).
import { GMAIL_TABLE } from './googleDrive.js';

const GMAIL_SEND = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

/**
 * Strip CR/LF from anything used as an RFC 2822 header value.
 *
 * Subjects and display names carry studio-controlled text (project names,
 * studio names). Without this, a name containing a newline could inject extra
 * headers — Bcc, or a second From. Gmail would likely reject the message, but
 * relying on that is how header injection bugs ship.
 * @param {unknown} v @returns {string}
 */
export function sanitizeHeaderValue(v) {
	return String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Sanitize a display name for use inside `From: Name <addr>`.
 *
 * CRLF is flattened by sanitizeHeaderValue, but that alone still leaves a name
 * like "Studio Bcc: x@y" sitting inside the From line. Angle brackets and
 * commas are address delimiters, so they are stripped too: the studio's own
 * connected address is the only address in the header.
 * @param {unknown} v @returns {string}
 */
export function sanitizeDisplayName(v) {
	return String(v ?? '')
		.replace(/[\r\n]+/g, ' ')
		.replace(/[<>,\\]/g, '')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

/**
 * Base64url-encode a UTF-8 string for Gmail's `raw` field.
 * Gmail requires base64url WITHOUT padding, which btoa+atob will not give us
 * directly.
 * @param {string} s
 * @returns {string}
 */
export function base64UrlEncode(s) {
	const bytes = new TextEncoder().encode(s);
	let binary = '';
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Build the raw MIME message Gmail accepts for a plain-text send.
 *
 * @param {{to: string, subject: string, body: string, from?: string|null, fromName?: string|null, replyTo?: string|null}} msg
 * @returns {string} the raw message, ready for base64url encoding
 */
export function buildMimeMessage({ to, subject, body, from = null, fromName = null, replyTo = null }) {
	const headers = [
		`To: ${sanitizeHeaderValue(to)}`,
		`Subject: ${sanitizeHeaderValue(subject)}`
	];
	if (from) {
		const name = fromName ? `${sanitizeDisplayName(fromName)} ` : '';
		headers.push(`From: ${name}<${sanitizeHeaderValue(from)}>`);
	}
	if (replyTo) headers.push(`Reply-To: ${sanitizeHeaderValue(replyTo)}`);
	// 8bit + base64-free: body is already UTF-8, and Gmail handles the encoding.
	headers.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"');
	headers.push('Content-Transfer-Encoding: 8bit');

	// Blank line separates headers from body per RFC 2822.
	return `${headers.join('\r\n')}\r\n\r\n${body}`;
}

/**
 * Send one plain-text email through the studio's Gmail.
 * @param {string} accessToken
 * @param {{to: string, subject: string, body: string, from?: string|null, fromName?: string|null, replyTo?: string|null}} msg
 * @returns {Promise<{id: string, threadId?: string}>}
 */
export async function sendViaGmail(accessToken, msg) {
	const raw = base64UrlEncode(buildMimeMessage(msg));
	const res = await fetch(GMAIL_SEND, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${accessToken}`,
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({ raw })
	});
	if (!res.ok) {
		const detail = await res.text().catch(() => '');
		throw new Error(`Gmail rejected the email (HTTP ${res.status}): ${detail.slice(0, 300)}`);
	}
	return res.json();
}

/**
 * True when this studio has Gmail connected AND the feature is on.
 * Never throws — a failed lookup must fall back to Resend, never break mail.
 * @param {any} admin @param {string|null|undefined} agencyId
 */
export async function gmailAvailableFor(admin, agencyId) {
	if (!agencyId) return null;
	try {
		const { data, error } = await admin
			.from(GMAIL_TABLE)
			.select('user_id, google_account_email')
			.eq('user_id', agencyId)
			.maybeSingle();
		if (error || !data) return null;
		return { userId: data.user_id, email: data.google_account_email };
	} catch (e) {
		console.error('gmail availability check failed:', /** @type {any} */ (e)?.message);
		return null;
	}
}