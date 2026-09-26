import { createClient } from '@supabase/supabase-js';

const SERVICE_ROLE_KEY = process.env.SERVICE_ROLE_KEY;
const SUPABASE_URL = 'https://zhfpvkiqumzemknpfitp.supabase.co';
// SITE_URL must be supplied explicitly — this script refuses to silently
// default to production (that leak sent preview users to miseportal.com).
const SITE_URL = (process.env.SITE_URL || process.argv[3] || '').replace(/\/+$/, '');

if (!SERVICE_ROLE_KEY) {
  console.error('SERVICE_ROLE_KEY env var is required');
  process.exit(1);
}
if (!SITE_URL || !/^https?:\/\//.test(SITE_URL)) {
  console.error('Refusing to run: SITE_URL env var or 3rd argument is required.');
  console.error('Example: SITE_URL=https://mise-portal-preview.j-ortiz1148.workers.dev node generate-link.mjs user@example.com');
  console.error('This script will not default to production.');
  process.exit(1);
}

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

const email = process.argv[2] || 'j.ortiz1148@gmail.com';
const { data, error } = await supabaseAdmin.auth.admin.generateLink({
  type: 'magiclink',
  email,
  options: {
    redirectTo: `${SITE_URL}/auth/callback`,
  },
});

console.log('FULL RESPONSE:');
console.log(JSON.stringify({ data, error }, null, 2));
console.log('\nACTION LINK:');
console.log(data?.properties?.action_link ?? 'NOT FOUND');
