// src/hooks.server.js
import { redirect, isRedirect } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { resolveTenantByHost } from '$lib/studioDomains.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { TOUCH_WINDOW_MS } from '$lib/subscriberPulse.js';

/** @type {import('@sveltejs/kit').Handle} */
export async function handle({ event, resolve }) {
	let supabase;
	let sessionUser = null;

	// White-label tenant resolution: a verified custom domain maps the
	// request to its studio. Canonical hosts skip the lookup entirely, so
	// the hot path pays nothing. Best-effort — a failed lookup never blocks
	// the request.
	event.locals.tenant = null;
	try {
		const host = event.request.headers.get('host') || event.url.host;
		const admin = getAdminClient();
		event.locals.tenant = await resolveTenantByHost(admin, host);
	} catch (e) {
		console.error('tenant resolution failed:', /** @type {any} */ (e)?.message);
	}

	try {
		supabase = getSupabase(event.cookies);
		event.locals.supabase = supabase;
		const {
			data: { user: user }
		} = await supabase.auth.getUser();
		sessionUser = user ?? null;
		if (sessionUser) {
			// deleted_at only exists once migration 030 is applied; fall
			// back to the role-only select pre-migration (fail-open: no
			// deleted accounts can exist before the column does).
			/** @type {{ role: any, deleted_at?: string | null, suspended_at?: string | null } | null} */
			let userRecord = null;
			const withDeleted = await supabase
				.from('users')
				.select('role, deleted_at, suspended_at')
				.eq('email', sessionUser.email)
				.single();
			if (withDeleted.error && /deleted_at|suspended_at/i.test(withDeleted.error.message || '')) {
				const { data } = await supabase
					.from('users')
					.select('role')
					.eq('email', sessionUser.email)
					.single();
				userRecord = data ?? null;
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
					console.log(`deleted account blocked at login: ${sessionUser.email}`);
					try {
						await supabase.auth.signOut();
					} catch (signOutError) {
						console.error('deleted-account sign-out failed:', signOutError);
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
					console.log(`suspended account blocked at login: ${sessionUser?.email}`);
					try {
						await supabase.auth.signOut();
					} catch (signOutError) {
						console.error('suspended-account sign-out failed:', signOutError);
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
			// Subscriber Pulse activity touch (pulse-v1-spec §2, as
			// remediated): an agency account's presence in the app IS
			// the activity signal. ONE timestamp is captured at touch
			// start and used for both the new value and the throttle
			// cutoff. The write is a single conditional UPDATE whose
			// WHERE guard (stored value NULL, or older than the
			// cutoff) is the sole throttle and monotonicity authority:
			// the database re-evaluates the guard against the locked
			// row, so concurrent requests serialize, at most one
			// applies, and the timestamp can never move backward.
			// There is no separate read and no JS-side decision — the
			// update's outcome is the decision (1 row returned =
			// touched; 0 rows = the guard declined: already fresh, or
			// a racing request won — a normal no-op, not an error, no
			// retry). Written via the admin client (service_role —
			// `authenticated` holds no UPDATE grant on this column).
			// Completion: when the platform offers waitUntil
			// (adapter-cloudflare supplies ctx at runtime; App.Platform
			// does not declare it), the touch promise is registered
			// with it and NOT awaited — waitUntil is a bounded,
			// best-effort lifetime extension, not a durability
			// guarantee; a lost touch costs one activity sample. With
			// no platform context the touch is awaited before the
			// handler proceeds (the fallback waits). Either way the
			// touch catches its own failures, logs them, and never
			// blocks or fails the request.
			// MECHANISM DEPARTURE from §2 as originally drafted: the
			// spec's "detached and fire-and-forget" read-decide-write
			// is replaced by this guarded update + waitUntil/await
			// completion; the observable contract (non-blocking in
			// production, fail-silent, one write per hour) is
			// unchanged. Deleted/suspended accounts nulled
			// sessionUser above, so they never reach this block.
			if (sessionUser && sessionUser.role === 'agency') {
				const agencyEmail = sessionUser.email;
				const touch = (async () => {
					try {
						const touchedAt = new Date();
						const cutoff = new Date(touchedAt.getTime() - TOUCH_WINDOW_MS).toISOString();
						const admin = getAdminClient();
						const { data: updated, error } = await admin
							.from('users')
							.update({ last_active_at: touchedAt.toISOString() })
							.eq('email', agencyEmail)
							.or(`last_active_at.is.null,last_active_at.lt.${cutoff}`)
							.select('id');
						if (error) {
							console.error('pulse activity touch failed:', error.message);
						}
						// `updated` length is the outcome: 1 = touched,
						// 0 = guard declined (normal no-op, no retry).
						void updated;
					} catch (touchError) {
						console.error('pulse activity touch failed:', touchError);
					}
				})();
				const platform = /** @type {any} */ (event.platform);
				const waitUntil = platform?.ctx?.waitUntil;
				if (typeof waitUntil === 'function') {
					waitUntil.call(platform.ctx, touch);
				} else {
					await touch;
				}
			}
		}
		event.locals.user = sessionUser;
	} catch (authError) {
		// SvelteKit redirects (e.g. the deleted-account bounce above) are
		// thrown as exceptions — rethrow them, only real auth failures land
		// in the log.
		if (isRedirect(authError)) throw authError;
		console.error('Auth session lookup failed:', authError);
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
							return new Response(SUPPORT_VIEW_BLOCK_REASON, { status: 403 });
						}
					}
				}
			} catch (e) {
				console.error('support-view mutation block failed:', e);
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
				console.error('intake guard check failed:', e);
			}
		}
		if (!intakeOpen) {
			// Preserve the destination so the post-login landing continues where
			// the client was headed (e.g. an invoice email link) instead of
			// stranding them on the dashboard.
			throw redirect(303, `/login?next=${encodeURIComponent(event.url.pathname + event.url.search)}`);
		}
	}

	return await resolve(event);
}
