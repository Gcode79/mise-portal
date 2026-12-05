// Sanitized diagnostic logging for the authentication flow (R2,
// auth-hardening 2026-12-03). Emits ONE structured record per event on
// console.error — the channel Workers observability captures — carrying
// only an event name, a provider error CODE, and the auth UUID. Error
// MESSAGES are never logged here: provider messages can embed row data
// or addresses. Codes are kept only when they match a strict safe
// pattern; anything else collapses to 'unspecified'. The user id is
// kept only when it is UUID-shaped.
const SAFE_CODE = /^[A-Za-z0-9_]{2,32}$/;
const UUID_SHAPE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * @param {string} event short event name, e.g. 'otp_session_missing'
 * @param {{ code?: unknown, userId?: unknown }} [fields]
 */
export function logAuthDiagnostic(event, fields = {}) {
	const code = typeof fields.code === 'string' && SAFE_CODE.test(fields.code) ? fields.code : 'unspecified';
	const userId = typeof fields.userId === 'string' && UUID_SHAPE.test(fields.userId) ? fields.userId : null;
	console.error(JSON.stringify({ scope: 'auth-diagnostic', event: String(event), code, userId }));
}
