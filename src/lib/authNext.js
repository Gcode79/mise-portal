// src/lib/authNext.js — the single same-origin redirect validator.
//
// Both post-auth redirect sinks (/auth/callback and /login) previously
// carried their own copy of this check ("mirrors the sink validation"
// in login's comment). One implementation now: a `next` value is only
// ever a same-origin absolute path — single leading slash, never //
// (protocol-relative) or /\ (backslash-normalized by browsers to //).
// Anything else falls back instead of redirecting off-site.

/**
 * @param {string | null | undefined} raw candidate `next` value
 * @param {string | null} [fallback] value to return for anything unsafe
 * @returns {string | null}
 */
export function sanitizeNext(raw, fallback = null) {
	return raw && /^\/[^/\\]/.test(raw) ? raw : fallback;
}
