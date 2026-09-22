// Service-role Supabase client for trusted server-side work
// (Stripe webhooks, agency grant application, cross-user lookups).
// Bypasses RLS — server only, never import into browser code.
import { createClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/private';

let cached = null;

export function getAdminClient() {
	if (cached) return cached;
	const url = env.PUBLIC_SUPABASE_URL;
	const key = env.SUPABASE_SERVICE_ROLE_KEY;
	if (!url || !key) throw new Error('Missing PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
	cached = createClient(url, key);
	return cached;
}
