// Service-role Supabase client for trusted server-side work
// (Stripe webhooks, agency grant application, cross-user lookups).
// Bypasses RLS — server only, never import into browser code.
//
// Env is resolved per-request via serverEnv() rather than
// `$env/dynamic/private`, which the build emitted as an empty object.
import { createClient } from '@supabase/supabase-js';
import { serverEnv } from './serverEnv.js';

/** @type {any} */
let cached = null;
/** @type {string | null} Cache key for `cached`: the url + key it was built from. */
let cachedFor = null;

export function getAdminClient() {
	const { env } = serverEnv();
	const url = env.PUBLIC_SUPABASE_URL;
	const key = env.SUPABASE_SERVICE_ROLE_KEY;
	if (!url || !key) throw new Error('Missing PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
	// Keyed cache: the client is rebuilt when the resolved url/key
	// change (secret rotation in a long-lived isolate, dev env swaps)
	// instead of the first env winning forever. The key itself is
	// never logged.
	const cacheKey = `${url}\n${key}`;
	if (cached && cachedFor === cacheKey) return cached;
	cached = createClient(url, key, {
		auth: { persistSession: false, autoRefreshToken: false }
	});
	cachedFor = cacheKey;
	return cached;
}
