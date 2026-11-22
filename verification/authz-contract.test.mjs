// authz-contract.test.mjs — PROPOSED synthetic tests for the
// corrected AUTHZ assessment, revision 3. Pure stubs: every
// failure class the corrected checker must reject is fed in as a
// canned response, including the attempt-4 regression (a 500
// counted as "denied" under the old status-only rule), foreign-
// origin and lookalike login URLs, query-string tricks, denial
// text at the wrong location, unsuccessful login responses, and
// malformed responses (which must be rejected without throwing).
// No stack, no network.
// Run: node verification/authz-contract.test.mjs
import { assessEntitled, assessDenied, assessAnonymous } from './authz-assess.mjs';

const ORIGIN = 'http://app.invalid';
const PROJECT_URL = `${ORIGIN}/project/00000000-0000-4000-8000-000000000000`;
const MARKER = 'Verification Project';
// Pinned from src/routes/login/+page.svelte:26 at the candidate
// commit — the login card's static subtitle, rendered unconditionally.
const LOGIN_MARKER = 'Use your email to sign in or create an account.';
const ctx = { projectUrl: PROJECT_URL, projectMarker: MARKER, loginMarker: LOGIN_MARKER };
const page = (extra = '') => `<html><body><h1>${MARKER}</h1>${extra}</body></html>`;
const loginPage = `<html><body><form>${LOGIN_MARKER}</form></body></html>`;
const res = (status, body, finalUrl = PROJECT_URL, extra = {}) => ({ status, finalUrl, body, ...extra });

const checks = [];
const expect = (name, fn, want, reasonPart) => {
	let verdict;
	try {
		verdict = fn();
	} catch (e) {
		checks.push(false);
		console.log(`FAIL ${name} — assessor THREW: ${e.message}`);
		return;
	}
	const pass = verdict.ok === want && (!reasonPart || verdict.reason.includes(reasonPart));
	checks.push(pass);
	console.log(`${pass ? 'PASS' : 'FAIL'} ${name} — ${verdict.reason}`);
};

// ── Entitled: only the positively identified project page passes ──
expect('entitled: 200 + project marker at the project URL passes',
	() => assessEntitled(res(200, page()), ctx), true);
expect('entitled: project URL with a tracking query still passes (location = origin + pathname)',
	() => assessEntitled(res(200, page(), `${PROJECT_URL}?utm=x`), ctx), true);
expect('entitled: blank 200 fails',
	() => assessEntitled(res(200, '<html><body></body></html>'), ctx), false);
expect('entitled: login page served at the project URL fails',
	() => assessEntitled(res(200, loginPage), ctx), false);
expect('entitled: HTTP 500 fails',
	() => assessEntitled(res(500, 'TypeError: Cannot read properties of null'), ctx), false);
expect('entitled: completed login redirect fails',
	() => assessEntitled(res(200, loginPage, `${ORIGIN}/login`), ctx), false);
expect('entitled: unexpected redirect target fails',
	() => assessEntitled(res(200, page(), `${ORIGIN}/dashboard`), ctx), false);
expect('entitled: denial render for an entitled identity fails',
	() => assessEntitled(res(200, '<html><body>Project not found.</body></html>'), ctx), false);
expect('entitled: transport failure fails',
	() => assessEntitled({ error: 'socket hang up' }, ctx), false);
expect('entitled: foreign-origin redirect hop fails even when the final page looks right',
	() => assessEntitled(res(200, page(), PROJECT_URL, { urlChain: [PROJECT_URL, 'https://evil.example/bounce', PROJECT_URL] }), ctx), false);
expect('entitled: same-origin redirect history passes',
	() => assessEntitled(res(200, page(), PROJECT_URL, { urlChain: [PROJECT_URL] }), ctx), true);

// ── Denied (authenticated stranger): designed denials only ────────
expect('denied: in-portal not-found render at the project location passes',
	() => assessDenied(res(200, '<html><body>Project not found.</body></html>'), ctx), true);
expect('denied: in-portal wrong-email render passes',
	() => assessDenied(res(200, "<html><body>You're signed in as x, but this project was shared with a different email address.</body></html>"), ctx), true);
expect('denied: completed login redirect passes',
	() => assessDenied(res(200, loginPage, `${ORIGIN}/login`), ctx), true);
expect('denied: HTTP 403 at the protected endpoint passes',
	() => assessDenied(res(403, 'Forbidden'), ctx), true);
expect('denied: HTTP 500 fails — a crash is not a denial (attempt-4 regression)',
	() => assessDenied(res(500, 'TypeError: Cannot read properties of null'), ctx), false);
expect('denied: project content leak fails',
	() => assessDenied(res(200, page('Project not found.')), ctx), false);
expect('denied: blank 200 fails',
	() => assessDenied(res(200, '<html><body></body></html>'), ctx), false);
expect('denied: transport failure fails',
	() => assessDenied({ error: 'ECONNRESET' }, ctx), false);
expect('denied: denial text at the WRONG path fails',
	() => assessDenied(res(200, '<html><body>Project not found.</body></html>', `${ORIGIN}/other`), ctx), false);
expect('denied: denial text on a FOREIGN origin fails',
	() => assessDenied(res(200, '<html><body>Project not found.</body></html>', 'https://evil.example/project/00000000-0000-4000-8000-000000000000'), ctx), false);
expect('denied: 403 from a different path fails (not the protected endpoint)',
	() => assessDenied(res(403, 'Forbidden', `${ORIGIN}/api/thing`), ctx), false);

// ── Login-destination contract (denied + anonymous share it) ──────
expect('login: foreign-origin /login fails for the stranger',
	() => assessDenied(res(200, loginPage, 'https://evil.example/login'), ctx), false);
expect('login: foreign-origin /login fails for anonymous',
	() => assessAnonymous(res(200, loginPage, 'https://evil.example/login'), ctx), false);
expect('login: /login-lookalike path fails (/login-help)',
	() => assessDenied(res(200, loginPage, `${ORIGIN}/login-help`), ctx), false);
expect('login: /login-lookalike path fails (/logins) for anonymous',
	() => assessAnonymous(res(200, loginPage, `${ORIGIN}/logins`), ctx), false);
expect('login: login text in the query string is not a login redirect (stranger, blank page)',
	() => assessDenied(res(200, '<html><body></body></html>', `${PROJECT_URL}?next=/login`), ctx), false);
expect('login: login text in the query string is not a login redirect (anonymous)',
	() => assessAnonymous(res(200, '<html><body></body></html>', `${PROJECT_URL}?error=login`), ctx), false);
expect('login: HTTP 500 at /login fails (unsuccessful login response)',
	() => assessDenied(res(500, 'boom', `${ORIGIN}/login`), ctx), false);
expect('login: 200 at /login WITHOUT the login marker fails (error page, not the login page)',
	() => assessAnonymous(res(200, '<html><body>Something went wrong</body></html>', `${ORIGIN}/login`), ctx), false);
expect('login: 403 at /login fails the login contract',
	() => assessAnonymous(res(403, 'Forbidden', `${ORIGIN}/login`), ctx), false);

// ── Anonymous: completed login redirect or 401/403 at the endpoint ─
expect('anonymous: completed login redirect passes',
	() => assessAnonymous(res(200, loginPage, `${ORIGIN}/login`), ctx), true);
expect('anonymous: HTTP 401 at the protected endpoint passes',
	() => assessAnonymous(res(401, 'Unauthorized'), ctx), true);
expect('anonymous: project content fails',
	() => assessAnonymous(res(200, page()), ctx), false);
expect('anonymous: HTTP 500 fails',
	() => assessAnonymous(res(500, 'boom'), ctx), false);
expect('anonymous: in-portal denial render is not an anonymous outcome (login redirect expected)',
	() => assessAnonymous(res(200, '<html><body>Project not found.</body></html>'), ctx), false);

// ── Malformed responses: rejected, never thrown ────────────────────
expect('malformed: null response fails without throwing',
	() => assessDenied(null, ctx), false);
expect('malformed: empty object fails without throwing',
	() => assessDenied({}, ctx), false);
expect('malformed: string status fails without throwing',
	() => assessEntitled({ status: '200', finalUrl: PROJECT_URL, body: page() }, ctx), false);
expect('malformed: unparseable finalUrl fails without throwing',
	() => assessEntitled({ status: 200, finalUrl: '::not a url::', body: page() }, ctx), false);
expect('malformed: missing body fails without throwing',
	() => assessEntitled({ status: 200, finalUrl: PROJECT_URL }, ctx), false);
expect('malformed: malformed urlChain fails without throwing',
	() => assessEntitled(res(200, page(), PROJECT_URL, { urlChain: ['::bad::'] }), ctx), false);

// ── Entitled requires exactly HTTP 200 ─────────────────────────────
expect('entitled: HTTP 201 with the project marker fails (exactly 200 required)',
	() => assessEntitled(res(201, page()), ctx), false, 'exactly 200');
expect('entitled: HTTP 404 error page echoing the project name fails',
	() => assessEntitled(res(404, page()), ctx), false, 'exactly 200');
expect('entitled: unfollowed HTTP 302 with the project marker fails',
	() => assessEntitled(res(302, page()), ctx), false, 'exactly 200');

// ── Checker misconfiguration: bad project markers never pass ───────
expect('misconfigured: missing projectMarker fails the entitled leg as misconfiguration',
	() => assessEntitled(res(200, page()), { projectUrl: PROJECT_URL, loginMarker: LOGIN_MARKER }), false, 'misconfigured');
expect('misconfigured: empty projectMarker fails the denied leg as misconfiguration',
	() => assessDenied(res(200, '<html><body>Project not found.</body></html>'), { ...ctx, projectMarker: '' }), false, 'misconfigured');
expect('misconfigured: non-string projectMarker fails the anonymous leg as misconfiguration',
	() => assessAnonymous(res(200, loginPage, `${ORIGIN}/login`), { ...ctx, projectMarker: 42 }), false, 'misconfigured');

const passed = checks.filter(Boolean).length;
console.log(`\n${passed}/${checks.length} authz-contract checks passed`);
process.exit(passed === checks.length ? 0 : 1);
