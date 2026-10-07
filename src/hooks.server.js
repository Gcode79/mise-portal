// src/hooks.server.js
import { redirect, isRedirect } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { resolveTenantByHost } from '$lib/studioDomains.js';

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
			/** @type {{ role: any, deleted_at?: string | null } | null} */
			let userRecord = null;
			const withDeleted = await supabase
				.from('users')
				.select('role, deleted_at')
				.eq('email', sessionUser.email)
				.single();
			if (withDeleted.error && /deleted_at/i.test(withDeleted.error.message || '')) {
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

    // Auth guard is active for protected routes
    const protectedRoutes = ['/project', '/dashboard', '/settings'];
	const isProtectedRoute = protectedRoutes.some((route) => event.url.pathname.startsWith(route));
	if (isProtectedRoute && !event.locals.user) {
		// Preserve the destination so the post-login landing continues where
		// the client was headed (e.g. an invoice email link) instead of
		// stranding them on the dashboard.
		throw redirect(303, `/login?next=${encodeURIComponent(event.url.pathname + event.url.search)}`);
	}

	return await resolve(event);
}
