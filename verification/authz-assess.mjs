// authz-assess.mjs — pure response assessment for the AUTHZ
// prerequisite, revision 3. Contracts come from the app's intended
// behavior (src/routes/project/[id]/+page.server.js): an entitled
// identity receives the project page itself; a non-entitled
// identity receives one of the designed denial states — the
// in-portal not-found render ("Project not found."), the
// in-portal wrong-email render ("…shared with a different email
// address…"), or a completed login redirect — and never project
// content.
//
// Location identity is origin + pathname, parsed — never substring
// matching: a foreign origin, a /login-lookalike path, or login
// text in a query string satisfies nothing. A login destination
// counts only when the full login contract holds (see
// isLoginDestination). 401/403 count only at the expected
// protected endpoint itself. In-portal denials count only at the
// expected project location. Entitlement requires exactly
// HTTP 200. Redirect history: as integrated in http-verify,
// followGet always records urlChain and the AUTHZ caller always
// passes it, so history inspection is active on every leg — any
// foreign-origin hop fails. The narrower final-destination-only
// guarantee applies only to a caller that omits urlChain.
//
// A response is { status, finalUrl, body, urlChain? } or
// { error } for a transport failure. Missing or malformed fields
// are rejected with a verdict, never by throwing.
export const DENIAL_MARKERS = [
	'Project not found.',
	'shared with a different email address'
];

const parse = (u) => {
	if (typeof u !== 'string' || !u) return null;
	try { return new URL(u); } catch { return null; }
};

function validate(res) {
	if (!res || typeof res !== 'object') return 'no response object';
	if (res.error) return null; // transport verdicts are handled by callers first
	if (typeof res.status !== 'number' || !Number.isFinite(res.status)) return 'status missing or not a number';
	if (!parse(res.finalUrl)) return 'finalUrl missing or unparseable';
	if (typeof res.body !== 'string') return 'body missing or not a string';
	if (res.urlChain !== undefined) {
		if (!Array.isArray(res.urlChain) || res.urlChain.some((u) => !parse(u))) {
			return 'urlChain present but malformed';
		}
	}
	return null;
}

function foreignHop(res, appOrigin) {
	if (!Array.isArray(res?.urlChain)) return null;
	for (const u of res.urlChain) {
		if (parse(u).origin !== appOrigin) return u;
	}
	return null;
}

const atLocation = (url, expected) =>
	url.origin === expected.origin && url.pathname === expected.pathname;

// The successful-login contract: the redirect chain ends at the
// app's own /login page, served successfully, carrying the login
// marker (a string unique to the login page, pinned by the
// caller). Anything else at a /login-shaped address — an error
// status, an error page, a foreign origin — is not a login.
function isLoginDestination(res, loc, app, loginMarker) {
	return (
		loc.origin === app.origin &&
		loc.pathname === '/login' &&
		res.status === 200 &&
		typeof loginMarker === 'string' && loginMarker.length > 0 &&
		res.body.includes(loginMarker)
	);
}

function pre(res, ctx) {
	if (!res || res.error) return { verdict: { ok: false, reason: `transport failure (${res?.error ?? 'no response'})` } };
	const bad = validate(res);
	if (bad) return { verdict: { ok: false, reason: `malformed response: ${bad}` } };
	const project = parse(ctx?.projectUrl);
	if (!project) return { verdict: { ok: false, reason: 'checker misconfigured: projectUrl missing or unparseable' } };
	if (typeof ctx?.projectMarker !== 'string' || ctx.projectMarker.length === 0) {
		return { verdict: { ok: false, reason: 'checker misconfigured: projectMarker missing, empty, or not a string' } };
	}
	const loc = parse(res.finalUrl);
	const hop = foreignHop(res, project.origin);
	if (hop) return { verdict: { ok: false, reason: `foreign-origin redirect hop: ${hop}` } };
	if (res.status >= 500) return { verdict: { ok: false, reason: `HTTP ${res.status} — a server error satisfies no contract` } };
	return { project, loc };
}

export function assessEntitled(res, ctx) {
	const p = pre(res, ctx);
	if (p.verdict) return p.verdict;
	const { project, loc } = p;
	if (res.status !== 200) return { ok: false, reason: `HTTP ${res.status} — entitlement requires exactly 200` };
	if (isLoginDestination(res, loc, project, ctx.loginMarker) || (loc.origin === project.origin && loc.pathname === '/login')) {
		return { ok: false, reason: 'redirected to the login page' };
	}
	if (!atLocation(loc, project)) return { ok: false, reason: `unexpected final location ${loc.origin}${loc.pathname}` };
	if (DENIAL_MARKERS.some((m) => res.body.includes(m))) return { ok: false, reason: 'a denial state rendered for an entitled identity' };
	if (!res.body.includes(ctx.projectMarker)) return { ok: false, reason: 'project content marker absent — a generic/blank 200 is not the project page' };
	return { ok: true, reason: 'the project page, positively identified by its content marker at the expected location' };
}

export function assessDenied(res, ctx) {
	const p = pre(res, ctx);
	if (p.verdict) return p.verdict;
	const { project, loc } = p;
	if (res.body.includes(ctx.projectMarker)) return { ok: false, reason: 'protected project content present in a denial response' };
	if (isLoginDestination(res, loc, project, ctx.loginMarker)) return { ok: true, reason: 'completed login redirect (own origin, /login, 200, login marker present)' };
	if (loc.origin === project.origin && loc.pathname === '/login') {
		return { ok: false, reason: 'login-shaped destination that does not satisfy the login contract (status or login marker)' };
	}
	if ((res.status === 401 || res.status === 403) && atLocation(loc, project)) {
		return { ok: true, reason: `HTTP ${res.status} at the protected endpoint` };
	}
	if (res.status === 200 && atLocation(loc, project) && DENIAL_MARKERS.some((m) => res.body.includes(m))) {
		return { ok: true, reason: 'designed in-portal denial render at the project location, no project content' };
	}
	return { ok: false, reason: `unrecognized response shape (HTTP ${res.status} at ${loc.origin}${loc.pathname}) — not a designed denial state` };
}

export function assessAnonymous(res, ctx) {
	const p = pre(res, ctx);
	if (p.verdict) return p.verdict;
	const { project, loc } = p;
	if (res.body.includes(ctx.projectMarker)) return { ok: false, reason: 'protected project content present for an anonymous request' };
	if (isLoginDestination(res, loc, project, ctx.loginMarker)) return { ok: true, reason: 'completed login redirect (own origin, /login, 200, login marker present)' };
	if (loc.origin === project.origin && loc.pathname === '/login') {
		return { ok: false, reason: 'login-shaped destination that does not satisfy the login contract (status or login marker)' };
	}
	if ((res.status === 401 || res.status === 403) && atLocation(loc, project)) {
		return { ok: true, reason: `HTTP ${res.status} at the protected endpoint` };
	}
	return { ok: false, reason: `unrecognized response shape (HTTP ${res.status} at ${loc.origin}${loc.pathname}) — expected a completed login redirect or 401/403 at the endpoint` };
}
