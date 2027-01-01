// tests/supabase-cookie-hardening.test.mjs — @supabase/ssr's server
// client passes DEFAULT_COOKIE_OPTIONS { httpOnly: false, ... } into
// setAll. Spreading those options AFTER our own flags let httpOnly:
// false ride through SvelteKit's cookies.set, overriding its
// httpOnly:true default — the session cookie (which carries the
// long-lived refresh token) and the PKCE code_verifier were readable
// by any JS on the page. The setAll handler now forces httpOnly:true
// and sameSite:'lax' AFTER the spread. Safe because this app has no
// browser supabase client and nothing reads document.cookie; every
// session read is server-side via getSupabase's getAll.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

describe('supabase session cookies are httpOnly', () => {
	it('setAll forces httpOnly:true after the ssr options spread', async () => {
		const src = await readFile(new URL('../src/lib/supabaseClient.js', import.meta.url), 'utf8');
		assert.match(
			src,
			/\{\s*\.\.\.options,\s*path:\s*'\/',\s*httpOnly:\s*true,\s*sameSite:\s*'lax'\s*\}/,
			'setAll must force httpOnly:true and sameSite:lax after spreading ssr options'
		);
	});

	it('the old override order (ssr options last) is gone', async () => {
		const src = await readFile(new URL('../src/lib/supabaseClient.js', import.meta.url), 'utf8');
		assert.doesNotMatch(src, /\{\s*path:\s*'\/',\s*\.\.\.options\s*\}/);
	});
});
