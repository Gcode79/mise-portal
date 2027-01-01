// src/lib/log.js — structured, credential-free logging (review item).
//
// One JSON line per event: { event, ...fields }. Fields are sanitized
// before they reach the log:
//   * keys that look secret-bearing (email, token, password, secret,
//     authorization, api key) are dropped outright;
//   * a string value that IS an email address is redacted;
//   * error messages are truncated (errorText).
//
// Whole error OBJECTS must never be logged at call sites: Supabase /
// Stripe / Resend errors routinely embed the request payload —
// recipients, names, tokens. Log `errorText(err)` (the message only)
// via logEvent, or keep the older `console.error('…:', err?.message)`
// house style; both are safe, object logging is not.

const SENSITIVE_KEY = /email|password|token|secret|authorization|api[-_]?key/i;
const EMAIL_VALUE = /^\S+@\S+\.\S+$/;
const MAX_TEXT = 300;

/**
 * Bounded, payload-free text for an unknown thrown value.
 * @param {unknown} err
 * @returns {string}
 */
export function errorText(err) {
	if (err == null) return 'unknown error';
	if (typeof err === 'string') return err.slice(0, MAX_TEXT);
	const message = /** @type {{ message?: unknown }} */ (err).message;
	return (typeof message === 'string' ? message : String(err)).slice(0, MAX_TEXT);
}

/**
 * Drops secret-looking keys and redacts bare-email values.
 * @param {Record<string, unknown>} [fields]
 * @returns {Record<string, unknown>}
 */
export function sanitizeFields(fields = {}) {
	/** @type {Record<string, unknown>} */
	const out = {};
	for (const [key, value] of Object.entries(fields)) {
		if (SENSITIVE_KEY.test(key)) continue;
		out[key] = typeof value === 'string' && EMAIL_VALUE.test(value) ? '[redacted-email]' : value;
	}
	return out;
}

/**
 * @param {'info' | 'warn' | 'error'} level
 * @param {string} event dotted event name, e.g. 'email.invoice_failed'
 * @param {Record<string, unknown>} [fields]
 */
export function logEvent(level, event, fields = {}) {
	const line = JSON.stringify({ event, ...sanitizeFields(fields) });
	if (level === 'error') console.error(line);
	else if (level === 'warn') console.warn(line);
	else console.log(line);
}
