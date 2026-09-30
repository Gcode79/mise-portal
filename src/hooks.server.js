// src/hooks.server.js
import { redirect } from '@sveltejs/kit';
import { getSupabase } from '$lib/supabaseClient.js';

/** @type {import('@sveltejs/kit').Handle} */
export async function handle({ event, resolve }) {
	let supabase;
	let sessionUser = null;

	try {
		supabase = getSupabase(event.cookies);
		event.locals.supabase = supabase;
		const {
			data: { user: user }
		} = await supabase.auth.getUser();
		sessionUser = user ?? null;
		if (sessionUser) {
			const { data: userRecord } = await supabase
				.from('users')
				.select('role')
				.eq('email', sessionUser.email)
				.single();
			if (userRecord) {
				sessionUser.role = userRecord.role;
			} else {
				sessionUser.role = 'client';
			}
		}
		event.locals.user = sessionUser;
	} catch (authError) {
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
