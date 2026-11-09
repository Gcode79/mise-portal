// src/hooks.server.js
import { redirect, isRedirect } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { resolveTenantByHost } from '$lib/studioDomains.js';
import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
import { evaluateSupportViewMutationBlock } from '$lib/supportAccess.js';

/**
 * The request hook, built by a dependency-injection factory so tests
 * can invoke the ACTUAL hook — not a re-implementation of it — with
 * mocked authentication/database dependencies and a spy for
 * `resolve`. The default export below is this same factory called
 * with the real dependencies; SvelteKit consumes that export exactly
 * as before. (Audit remediation 2026-11-04: the review required
 * executable evidence at the hook boundary itself.)
 * @param {{ getSupabaseClient?: typeof getSupabase, getAdmin?: typeof getAdminClient, resolveTenant?: typeof resolveTenantByHost }} [deps]
 * @returns {import('@sveltejs/kit').Handle}
 */
export function createHandle({
	getSupabaseClient = getSupabase,
	getAdmin = getAdminClient,
	resolveTenant = resolveTenantByHost
} = {}) {
	return async function handle({ event, resolve }) {
	let supabase;
	let sessionUser = null;

	// White-label tenant resolution: a verified custom domain maps the
	// request to its studio. Canonical hosts skip the lookup entirely, so
	// the hot path pays nothing. Best-effort — a failed lookup never blocks
	// the request.
	event.locals.tenant = null;
	try {
		const host = event.request.headers.get('host') || event.url.host;
		const admin = getAdmin();
		event.locals.tenant = await resolveTenant(admin, host);
	} catch (e) {
		console.error('tenant resolution failed:', /** @type {any} */ (e)?.message);
	}

	try {
		supabase = getSupabaseClient(event.cookies);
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
	// The decision itself lives in supportAccess.js with its
	// dependencies injected, so the exact hook boundary — including
	// lookup errors, thrown exceptions, the crafted-action case, and
	// the rule that a refusal returns before downstream handling — is
	// executable under tests without a live staging session.
	const supportBlock = await evaluateSupportViewMutationBlock({
		sessionUser,
		method: event.request.method,
		url: event.url,
		projectId: event.params?.id ?? event.params?.projectId,
		createAdminClient: getAdmin,
		blockReason: SUPPORT_VIEW_BLOCK_REASON
	});
	if (supportBlock) return supportBlock;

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
				const { data } = await getAdmin()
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
	};
}

/** @type {import('@sveltejs/kit').Handle} */
export const handle = createHandle();
