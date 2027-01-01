// POST /api/csp-report — CSP violation report sink.
//
// The Content-Security-Policy-Report-Only header (src/hooks.server.js)
// carries `report-to csp-endpoint`, and Reporting-Endpoints points
// that group here. Until this sink existed the reports were dropped
// by browsers and the "collect, tune, then enforce" plan had no data
// source; report-only now actually collects.
//
// Safety posture (this endpoint is unauthenticated by nature —
// browsers send reports without credentials):
//   * NO database writes, NO storage: each report becomes one bounded
//     structured log line. Worst case abuse is log volume, and the
//     body/entry caps below bound that too.
//   * Only allowlisted fields are logged: the effective directive and
//     the ORIGINS of the document/blocked URIs. Full URLs are never
//     logged — query strings and path segments on this app can carry
//     tokens (invite links, session ids) that must not reach logs.
//   * Always 204 — including malformed or oversized bodies (dropped)
//     — so a bad report can never trigger browser retry storms.
//
// Tuning use: filter Worker logs for `csp-violation`, group by
// directive + blocked origin, and only flip the policy to enforcing
// once real traffic is clean. That flip remains a separate, deliberate
// change — nothing here enforces anything.

const MAX_BODY_BYTES = 64 * 1024;
const MAX_REPORTS_PER_REQUEST = 20;

/** @param {unknown} value @returns {string | null} header-safe origin or keyword */
function safeOriginOrKeyword(value) {
	if (typeof value !== 'string' || value.length === 0) return null;
	if (value === 'inline' || value === 'eval') return value;
	try {
		return new URL(value).origin;
	} catch {
		return null;
	}
}

/**
 * @param {Record<string, unknown>} body one violation report (either
 *   the legacy report-uri shape — kebab-case keys — or the Reporting
 *   API shape — camelCase keys)
 */
function summarize(body) {
	const directive = body['effective-directive'] ?? body.effectiveDirective ?? body['violated-directive'] ?? body.violatedDirective;
	return {
		event: 'csp-violation',
		directive: typeof directive === 'string' ? directive.slice(0, 120) : null,
		blocked: safeOriginOrKeyword(body['blocked-uri'] ?? body.blockedURI),
		document: safeOriginOrKeyword(body['document-uri'] ?? body.documentURL)
	};
}

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ request }) => {
	try {
		const text = await request.text();
		if (text.length > 0 && text.length <= MAX_BODY_BYTES) {
			const parsed = JSON.parse(text);
			/** @type {Record<string, unknown>[]} */
			const bodies = [];
			if (Array.isArray(parsed)) {
				for (const entry of parsed.slice(0, MAX_REPORTS_PER_REQUEST)) {
					if (entry?.type === 'csp-violation' && entry.body) bodies.push(entry.body);
				}
			} else if (parsed?.['csp-report']) {
				bodies.push(parsed['csp-report']);
			}
			for (const body of bodies) {
				console.warn(JSON.stringify(summarize(body)));
			}
		}
	} catch {
		// Malformed report — dropped. Reporting must never error back.
	}
	return new Response(null, { status: 204 });
};
