// src/hooks.server.js
import { errorText } from './lib/log.js';
import { redirect, isRedirect } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { resolveTenantByHost } from '$lib/studioDomains.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';

// ---------------------------------------------------------------------------
// Security headers (findings #4), applied centrally to every response
// this hook returns or resolves. Set-if-absent: endpoints that set
// stricter per-response values (the vault byte routes set
// X-Frame-Options: DENY + a sandbox CSP for file downloads) keep theirs.
//
//   X-Frame-Options: SAMEORIGIN — cross-origin clickjacking is
//     refused, while the app's own SlideOver iframe (same-origin
//     pages only, src/lib/slideover.js) keeps working.
//   Content-Security-Policy-Report-Only — REPORT ONLY, deliberately:
//     an enforcing policy needs the inventory below verified against
//     live violation reports first (inline pre-paint script in
//     app.html, SvelteKit hydration, dynamically loaded Stripe.js in
//     settings/client, the Umami analytics script, Supabase REST /
//     realtime / storage, self-hosted fonts, blob: media). Flipping
//     this to an enforcing Content-Security-Policy without that pass
//     could break the app; report-only cannot. Reports now land at
//     POST /api/csp-report (directive `report-to csp-endpoint` +
//     Reporting-Endpoints header below) as bounded, credential-free
//     log lines (`csp-violation` in Worker logs) — the tuning data
//     source for any future enforcing flip.
//   Strict-Transport-Security — HTTPS requests only.
// ---------------------------------------------------------------------------
const CSP_REPORT_ONLY = [
	"default-src 'self'",
	"script-src 'self' 'unsafe-inline' https://js.stripe.com https://umami-jet-alpha.vercel.app",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob: https:",
	"font-src 'self' data:",
	"connect-src 'self' https://*.supabase.co wss://*.supabase.co https://js.stripe.com https://umami-jet-alpha.vercel.app",
	"frame-src 'self' https://js.stripe.com https://connect.stripe.com",
	"frame-ancestors 'self'",
	"base-uri 'self'",
	"form-action 'self'",
	'report-to csp-endpoint'
].join('; ');

/**
 * @param {Response} response
 * @param {URL} url
 * @returns {Response}
 */
function withSecurityHeaders(response, url) {
	const h = response.headers;
	if (!h.has('X-Frame-Options')) h.set('X-Frame-Options', 'SAMEORIGIN');
	if (!h.has('X-Content-Type-Options')) h.set('X-Content-Type-Options', 'nosniff');
	if (!h.has('Referrer-Policy')) h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	if (!h.has('Permissions-Policy')) h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
	// Authenticated HTML/API responses must never sit in a shared or
	// heuristic cache. Set-if-absent: stricter endpoint values (vault
	// files' no-store, tax-export/zapier no-store) and immutable static
	// asset caching keep theirs.
	if (!h.has('Cache-Control')) h.set('Cache-Control', 'private, no-cache, must-revalidate');
	if (!h.has('Content-Security-Policy-Report-Only')) {
		h.set('Content-Security-Policy-Report-Only', CSP_REPORT_ONLY);
	}
	if (!h.has('Reporting-Endpoints')) {
		h.set('Reporting-Endpoints', `csp-endpoint="${url.origin}/api/csp-report"`);
	}
	if (url.protocol === 'https:' && !h.has('Strict-Transport-Security')) {
		h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
	}
	return response;
}

/** @type {import('@sveltejs/kit').Handle} */
export async function handle({ event, resolve }) {
	let supabase;
	let sessionUser = null;

	// White-label tenant resolution: a verified custom domain maps the
	// request to its studio. Canonical/platform hosts skip the lookup
	// entirely (isReservedTenantHost), and API/asset paths skip it too
	// — the only consumer today is page rendering (login branding);
	// webhooks/cron/beacons neither need nor may depend on a tenant.
	// Best-effort — a failed lookup never blocks the request.
	event.locals.tenant = null;
	{
		const { pathname } = event.url;
		if (!pathname.startsWith('/api/') && !pathname.startsWith('/_app/')) {
			try {
				const host = event.request.headers.get('host') || event.url.host;
				const admin = getAdminClient();
				event.locals.tenant = await resolveTenantByHost(admin, host);
			} catch (e) {
				console.error('tenant resolution failed:', /** @type {any} */ (e)?.message);
			}
		}
	}

	try {
		supabase = getSupabase(event.cookies);
		event.locals.supabase = supabase;
		const {
			data: { user: user }
		} = await supabase.auth.getUser();
		sessionUser = user ?? null;
		if (sessionUser) {
			// Account gate lookup (findings #7): keyed by the immutable
			// auth user id — never by email, whose case/format is not
			// guaranteed to match public.users.email (production's
			// trigger inserts NEW.email as-is). .maybeSingle() because
			// "no row yet" is a legitimate state (brand-new user before
			// the trigger row lands), not an error.
			//
			// Fail CLOSED on lookup error (findings #7): this lookup is
			// what enforces the deleted/suspended gates below, so a
			// failed lookup must refuse the request (503) rather than
			// wave the session through as a client. The one tolerated
			// error is the pre-migration-030 schema (deleted_at /
			// suspended_at columns absent — no deleted accounts can
			// exist before the column does), which falls back to the
			// role-only select, still by id, still fail-closed if that
			// also errors.
			/** @type {{ role: any, deleted_at?: string | null, suspended_at?: string | null } | null} */
			let userRecord = null;
			const withDeleted = await supabase
				.from('users')
				.select('role, deleted_at, suspended_at')
				.eq('id', sessionUser.id)
				.maybeSingle();
			if (withDeleted.error && /deleted_at|suspended_at/i.test(withDeleted.error.message || '')) {
				const { data, error: roleError } = await supabase
					.from('users')
					.select('role')
					.eq('id', sessionUser.id)
					.maybeSingle();
				if (roleError) {
					console.error('account gate lookup failed (fail closed):', roleError.message);
					return withSecurityHeaders(new Response('Temporarily unavailable. Please try again shortly.', { status: 503 }), event.url);
				}
				userRecord = data ?? null;
			} else if (withDeleted.error) {
				console.error('account gate lookup failed (fail closed):', withDeleted.error.message);
				return withSecurityHeaders(new Response('Temporarily unavailable. Please try again shortly.', { status: 503 }), event.url);
			} else {
				userRecord = withDeleted.data ?? null;
			}
			if (userRecord) {
				sessionUser.role = userRecord.role;
				if (userRecord.deleted_at) {
					// Central deletion gate: a soft-deleted account cannot
					// use the app at all. The session is destroyed here so
					// every route and API action below sees a logged-out
					// user — one enforcement point, whole app covered.
					console.log('deleted account blocked at login: user', sessionUser.id);
					try {
						await supabase.auth.signOut();
					} catch (signOutError) {
						console.error('deleted-account sign-out failed:', errorText(signOutError));
					}
					sessionUser = null;
					event.locals.user = null;
					if (!event.url.pathname.startsWith('/login')) {
						throw redirect(303, '/login?error=account-deleted');
					}
				}
				if (userRecord.suspended_at && userRecord.role !== 'admin') {
					// Studio suspension gate (W2-5): the same central
					// enforcement point as deletion, one notch softer —
					// the account still exists, its subscription keeps
					// billing, and its clients keep portal access; only
					// the studio's own sign-in stops, until an admin
					// reinstates it from the drill-down controls.
					console.log('suspended account blocked at login: user', sessionUser?.id);
					try {
						await supabase.auth.signOut();
					} catch (signOutError) {
						console.error('suspended-account sign-out failed:', errorText(signOutError));
					}
					sessionUser = null;
					event.locals.user = null;
					if (!event.url.pathname.startsWith('/login')) {
						throw redirect(303, '/login?error=account-suspended');
					}
				}
			} else {
				sessionUser.role = 'client';
			}
		}
		event.locals.user = sessionUser;
	} catch (authError) {
		// SvelteKit redirects (e.g. the deleted-account bounce above) are
		// thrown as exceptions — rethrow them, only real auth failures land
		// in the log.
		if (isRedirect(authError)) throw authError;
		console.error('Auth session lookup failed:', errorText(authError));
	}

	// Support-view mutation block (Ruling 2, 2026-10-29): while an
	// admin holds a LIVE support session for a studio, every non-GET
	// request against that studio's project-keyed routes is refused
	// server-side with the B1 string — read-only is enforced here, not
	// by hiding buttons. The Enter/Exit actions are exempt (they start
	// and end sessions). The admin's own projects never match (agency
	// match), and without a live session an admin cannot be on the
	// route at all (canAccessProject gates the render).
	if (sessionUser && sessionUser.role === 'admin' && event.request.method !== 'GET') {
		const path = event.url.pathname;
		const projectKeyed =
			path.startsWith('/project/') ||
			path.startsWith('/dashboard/') ||
			path.startsWith('/vault/') ||
			path.startsWith('/api/projects/');
		const isSessionAction = [...event.url.searchParams.keys()].some(
			(k) => k === '/enterSupportView' || k === '/exitSupportView'
		);
		if (projectKeyed && !isSessionAction) {
			try {
				const pid = event.params?.id ?? event.params?.projectId;
				if (pid) {
					const admin = getAdminClient();
					const { data: proj } = await admin
						.from('projects')
						.select('agency_id')
						.eq('id', pid)
						.maybeSingle();
					if (proj?.agency_id && proj.agency_id !== sessionUser.id) {
						const { data: sess } = await admin
							.from('support_sessions')
							.select('id')
							.eq('admin_user_id', sessionUser.id)
							.eq('agency_id', proj.agency_id)
							.is('ended_at', null)
							.gt('expires_at', new Date().toISOString())
							.limit(1);
						if (sess && sess.length > 0) {
							return withSecurityHeaders(new Response(SUPPORT_VIEW_BLOCK_REASON, { status: 403 }), event.url);
						}
					}
				}
			} catch (e) {
				console.error('support-view mutation block failed:', errorText(e));
				// A02: fail CLOSED. This block exists to refuse mutations
				// during a live support session; when its own checks
				// cannot run, a non-GET project-keyed request is refused
				// rather than waved through on a logged error. The
				// healthy path above is unchanged.
				return withSecurityHeaders(new Response(SUPPORT_VIEW_BLOCK_REASON, { status: 403 }), event.url);
			}
		}
	}

    // Auth guard is active for protected routes
    const protectedRoutes = ['/project', '/dashboard', '/settings'];
	const isProtectedRoute = protectedRoutes.some((route) => event.url.pathname.startsWith(route));
	if (isProtectedRoute && !event.locals.user) {
		// Client Intake exemption (Wave 3, Ruling 4): a project with
		// intake enabled exposes a write-only, no-login drop zone on
		// its own page. Anonymous requests to that ONE page pass;
		// the load renders only the drop zone for them and the
		// intake action re-verifies the toggle before accepting
		// bytes. Fail-closed: any doubt keeps the login redirect.
		let intakeOpen = false;
		const intakeMatch = event.url.pathname.match(/^\/project\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\/?$/);
		if (intakeMatch) {
			try {
				const { data } = await getAdminClient()
					.from('projects')
					.select('intake_enabled')
					.eq('id', intakeMatch[1])
					.maybeSingle();
				intakeOpen = data?.intake_enabled === true;
			} catch (e) {
				console.error('intake guard check failed:', errorText(e));
			}
		}
		if (!intakeOpen) {
			// Preserve the destination so the post-login landing continues where
			// the client was headed (e.g. an invoice email link) instead of
			// stranding them on the dashboard.
			throw redirect(303, `/login?next=${encodeURIComponent(event.url.pathname + event.url.search)}`);
		}
	}

	return withSecurityHeaders(await resolve(event), event.url);
}
