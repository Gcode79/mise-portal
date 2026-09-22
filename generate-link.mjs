import { createClient } from '@supabase/supabase-js';

const SERVICE_ROLE_KEY = process.env.SERVICE_ROLE_KEY;
const SUPABASE_URL = 'https://zhfpvkiqumzemknpfitp.supabase.co';

if (!SERVICE_ROLE_KEY) {
  console.error('SERVICE_ROLE_KEY env var is required');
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
    redirectTo: 'https://miseportal.com/auth/callback',
  },
});

console.log('FULL RESPONSE:');
console.log(JSON.stringify({ data, error }, null, 2));
console.log('\nACTION LINK:');
console.log(data?.properties?.action_link ?? 'NOT FOUND');