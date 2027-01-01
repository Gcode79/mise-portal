// tests/supabaseAdmin.test.mjs — review item: the service-role client
// cache is keyed by the url+key it was built from (first env no longer
// wins forever in a long-lived isolate), and the client is created
// with explicit no-session auth options like every script uses.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const URL_A = 'https://aaa.supabase.co';
const URL_B = 'https://bbb.supabase.co';

describe('getAdminClient cache keying', () => {
	it('same env → same client; changed key or url → rebuilt client', async () => {
		process.env.PUBLIC_SUPABASE_URL = URL_A;
		process.env.SUPABASE_SERVICE_ROLE_KEY = 'key-one';
		const mod = await import('../src/lib/supabaseAdmin.js?cache-test=1');

		const first = mod.getAdminClient();
		assert.equal(mod.getAdminClient(), first, 'unchanged env reuses the cached client');

		process.env.SUPABASE_SERVICE_ROLE_KEY = 'key-two';
		const rotated = mod.getAdminClient();
		assert.notEqual(rotated, first, 'a rotated service key rebuilds the client');

		process.env.PUBLIC_SUPABASE_URL = URL_B;
		const moved = mod.getAdminClient();
		assert.notEqual(moved, rotated, 'a changed url rebuilds the client');
		assert.equal(typeof moved.from, 'function');
	});

	it('passes explicit no-session auth options (source pin)', async () => {
		const src = await readFile('src/lib/supabaseAdmin.js', 'utf8');
		assert.match(src, /persistSession:\s*false/);
		assert.match(src, /autoRefreshToken:\s*false/);
	});
});
