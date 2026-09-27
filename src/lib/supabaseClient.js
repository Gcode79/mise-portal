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
		cookies: {
			getAll: () => cookies.getAll(),
			setAll: (cookiesToSet) => {
				try {
					cookiesToSet.forEach(({ name, value, options }) =>
						cookies.set(name, value, { path: '/', ...options })
					);
				} catch {
					// Called from a context without a writable response (e.g. reading a session).
					// Safe to ignore — nothing to persist there.
				}
			}
		}
	});
}
