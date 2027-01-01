// tests/identity-by-id.test.mjs — review item: session-user identity
// lookups key on the immutable user id, never the (as-inserted) email;
// a role lookup ERROR fails closed (null) instead of manufacturing
// the 'client' role, while a genuinely absent row keeps the
// documented pre-grant 'client' default.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { getUserRole, ROLE_CLIENT, ROLE_AGENCY } from '../src/lib/roles.js';
import { getConnectState } from '../src/lib/connect.js';

/**
 * Minimal users-table fake recording the eq() key and terminal call.
 * @param {{ data?: any, error?: any }} result
 */
function fakeUsers(result) {
	const calls = { eq: null, terminal: null };
	const chain = {
		select: () => chain,
		eq: (/** @type {string} */ col, /** @type {any} */ val) => {
			calls.eq = [col, val];
			return chain;
		},
		single: async () => {
			calls.terminal = 'single';
			return result;
		},
		maybeSingle: async () => {
			calls.terminal = 'maybeSingle';
			return result;
		}
	};
	return { supabase: { from: () => chain }, calls };
}

describe('getUserRole', () => {
	it('returns the stored role, looked up by id via maybeSingle', async () => {
		const { supabase, calls } = fakeUsers({ data: { role: ROLE_AGENCY }, error: null });
		assert.equal(await getUserRole(supabase, { id: 'u-1' }), ROLE_AGENCY);
		assert.deepEqual(calls.eq, ['id', 'u-1']);
		assert.equal(calls.terminal, 'maybeSingle');
	});

	it('keeps the documented client default when no row exists', async () => {
		const { supabase } = fakeUsers({ data: null, error: null });
		assert.equal(await getUserRole(supabase, { id: 'u-new' }), ROLE_CLIENT);
	});

	it('fails closed (null) on a lookup error — never invents client', async () => {
		const { supabase } = fakeUsers({ data: null, error: { message: 'db down' } });
		assert.equal(await getUserRole(supabase, { id: 'u-1' }), null);
	});

	it('returns null without an id', async () => {
		const { supabase, calls } = fakeUsers({ data: { role: ROLE_AGENCY }, error: null });
		assert.equal(await getUserRole(supabase, null), null);
		assert.equal(await getUserRole(supabase, {}), null);
		assert.equal(calls.eq, null);
	});
});

describe('getConnectState', () => {
	it('looks the agency row up by user id, not email', async () => {
		const row = { id: 'u-9', email: 'MixedCase@Example.com' };
		const { supabase, calls } = fakeUsers({ data: row, error: null });
		assert.equal(await getConnectState(supabase, 'u-9'), row);
		assert.deepEqual(calls.eq, ['id', 'u-9']);
	});

	it('returns null without an id and propagates lookup errors', async () => {
		const { supabase } = fakeUsers({ data: null, error: null });
		assert.equal(await getConnectState(supabase, undefined), null);
		const broken = fakeUsers({ data: null, error: { message: 'nope' } });
		await assert.rejects(() => getConnectState(broken.supabase, 'u-1'), /connect state lookup failed/);
	});
});

describe('session-email lookups are gone from dashboard/settings/connect routes', () => {
	it('no .eq(email, <session user>.email) remains in the converted files', async () => {
		for (const f of [
			'src/routes/dashboard/+page.server.js',
			'src/routes/settings/+page.server.js',
			'src/lib/connect.js',
			'src/routes/api/connect/onboard/+server.js',
			'src/routes/api/connect/refresh/+server.js',
			'src/routes/api/connect/return/+server.js'
		]) {
			const src = await readFile(f, 'utf8');
			assert.ok(!src.includes(".eq('email', user.email)"), `${f} still keys on user.email`);
			assert.ok(!src.includes(".eq('email', email)"), `${f} still keys on email`);
			assert.ok(!src.includes('getConnectState(admin, locals.user.email)'), `${f} still passes session email`);
		}
	});
});
