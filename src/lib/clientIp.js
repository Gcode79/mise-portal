// src/lib/clientIp.js
//
// The ONE way audit data (terms acceptance, signature audit log)
// gets a client IP. Pure and unit-tested (tests/clientIp.test.mjs).
//
// Policy (findings #13): prefer `CF-Connecting-IP` — on Cloudflare
// that header is set by the edge from the real TCP peer and cannot be
// forged by the client. NEVER trust the first `x-forwarded-for`
// entry: Cloudflare appends to any client-supplied XFF, so entry [0]
// is attacker-controlled. Behind the Cloudflare adapter,
// SvelteKit's getClientAddress() also resolves to the CF IP, so it
// is an acceptable fallback when the header is absent (local dev).
//
// Returns null when nothing trustworthy is available; callers that
// store a sentinel (signup's consent cookie) map null themselves.

/**
 * @param {{ headers?: { get?: (name: string) => string | null } } | any} request
 * @param {string | null | undefined} [fallbackAddress] e.g. getClientAddress()
 * @returns {string | null}
 */
export function getClientIp(request, fallbackAddress) {
	const raw = request?.headers?.get?.('cf-connecting-ip') ?? null;
	const fromHeader = typeof raw === 'string' ? raw.trim() : '';
	if (fromHeader && !/[\s,;"]/.test(fromHeader)) return fromHeader;

	const fallback = typeof fallbackAddress === 'string' ? fallbackAddress.trim() : '';
	if (fallback && !/[\s,;"]/.test(fallback)) return fallback;

	return null;
}
