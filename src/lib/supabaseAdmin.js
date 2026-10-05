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

export function getAdminClient() {
	if (cached) return cached;
	const { env } = serverEnv();
	const url = env.PUBLIC_SUPABASE_URL;
	const key = env.SUPABASE_SERVICE_ROLE_KEY;
	if (!url || !key) throw new Error('Missing PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
	cached = createClient(url, key);
	return cached;
}
