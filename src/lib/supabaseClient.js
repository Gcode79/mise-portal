// src/lib/supabaseClient.js
import { createServerClient } from '@supabase/ssr';
import { serverEnv } from './serverEnv.js';

/**
 * Request-scoped Supabase server client.
 *
 * Auth state (session + the PKCE code verifier used by magic links) is persisted
 * in cookies via the SvelteKit `cookies` handle. This is essential on Cloudflare
 * Workers: each request may land on a different isolate, so anything kept in
 * memory (like a bare `createClient`) is lost between the request that sends the
 * magic link and the request that handles the callback.
 *
 * @param {import('@sveltejs/kit').Cookies} cookies
 */
export function getSupabase(cookies) {
	// Resolved per-request: `$env/dynamic/public` compiles to an empty object
	// in this build, so PUBLIC_* reads returned undefined at runtime.
	const { env } = serverEnv();
	const supabaseUrl = env.PUBLIC_SUPABASE_URL || '';
	const supabaseAnonKey = env.PUBLIC_SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing PUBLIC_SUPABASE_URL / PUBLIC_SUPABASE_ANON_KEY env vars');
}

	return createServerClient(supabaseUrl, supabaseAnonKey, {
		// PKCE explicitly, not by default. flowType is a client option (there is
		// no dashboard toggle for it). With implicit flow, sign-in/OTP emails
		// come back as `#access_token=...` fragment tokens, and a Cloudflare
		// Worker never receives the fragment - so /auth/callback saw no `code`,
		// skipped the exchange, and bounced the buyer to /login while Supabase
		// had still confirmed their address. With 'pkce' the email carries
		// `?code=`, which /auth/callback exchanges via exchangeCodeForSession.
		// @supabase/ssr persists the code_verifier through the cookie handlers
		// below, so no manual verifier plumbing is needed.
		auth: { flowType: 'pkce' },
		cookies: {
			getAll: () => cookies.getAll(),
			setAll: (cookiesToSet) => {
				try {
					cookiesToSet.forEach(({ name, value, options }) =>
						// httpOnly forced AFTER the ssr options spread: @supabase/ssr
						// defaults httpOnly:false (browser-client parity), which used to
						// override SvelteKit's httpOnly default and expose the
						// refresh-token-bearing session cookie (and the PKCE verifier)
						// to any JS on the page. No browser supabase client exists in
						// this app — every session read is server-side — so httpOnly
						// true breaks nothing (nothing reads document.cookie).
						cookies.set(name, value, { ...options, path: '/', httpOnly: true, sameSite: 'lax' })
					);
				} catch {
					// Called from a context without a writable response (e.g. reading a session).
					// Safe to ignore — nothing to persist there.
				}
			}
		}
	});
}
