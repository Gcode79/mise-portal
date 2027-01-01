// scripts/generate-link.mjs — mint a Supabase magic-link action URL
// for ONE explicitly named user, against an explicitly named project.
//
//   SUPABASE_URL=https://<project>.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=… \
//   SITE_URL=https://mise-portal-staging.<account>.workers.dev \
//   npm run generate:link -- user@example.com
//
// Safety rails (findings #10): no hardcoded project URL, no default
// recipient, no silent production target, and only the action link
// is printed — never the full auth response. All three env vars and
// the email argument are required; the script refuses to run without
// them and names what is missing.
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SERVICE_ROLE_KEY || '';
const SITE_URL = (process.env.SITE_URL || '').replace(/\/+$/, '');
const email = (process.argv[2] || '').trim();

const missing = [];
if (!SUPABASE_URL) missing.push('SUPABASE_URL (or PUBLIC_SUPABASE_URL)');
if (!SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
if (!SITE_URL || !/^https?:\/\//.test(SITE_URL)) missing.push('SITE_URL (e.g. https://mise-portal-staging.<account>.workers.dev)');
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) missing.push('a recipient email argument: npm run generate:link -- user@example.com');

if (missing.length) {
	console.error('Refusing to run — missing/invalid:');
	for (const m of missing) console.error(`  - ${m}`);
	process.exit(1);
}

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
	auth: { autoRefreshToken: false, persistSession: false }
});

const { data, error } = await supabaseAdmin.auth.admin.generateLink({
	type: 'magiclink',
	email,
	options: { redirectTo: `${SITE_URL}/auth/callback` }
});

if (error) {
	console.error(`generateLink failed: ${error.message}`);
	process.exit(1);
}

const actionLink = data?.properties?.action_link;
if (!actionLink) {
	console.error('generateLink returned no action_link.');
	process.exit(1);
}
console.log(actionLink);
