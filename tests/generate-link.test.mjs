// Findings #10 — scripts/generate-link.mjs rails, executed:
//   * refuses to run without env/argument (no hardcoded project, no
//     default recipient, no silent production target);
//   * source contains no project URL, no personal-address default,
//     and never prints the full generateLink response.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const src = readFileSync(new URL('../scripts/generate-link.mjs', import.meta.url), 'utf8');

describe('generate-link source rails', () => {
	it('hardcodes no Supabase project URL and no default recipient', () => {
		assert.ok(!/supabase\.co/.test(src.replace('https://<project>.supabase.co', '')), 'no literal project host');
		assert.ok(!/j\.ortiz1148|gmail\.com/.test(src), 'no personal email default');
		assert.ok(!/FULL RESPONSE|JSON\.stringify\(\{\s*data/.test(src), 'never prints the full response');
	});
});

describe('generate-link execution rails', () => {
	it('refuses with a plain missing-list when env and argument are absent', () => {
		let code = 0;
		let out = '';
		try {
			execFileSync(process.execPath, ['scripts/generate-link.mjs'], {
				cwd: new URL('..', import.meta.url).pathname,
				env: { PATH: process.env.PATH },
				encoding: 'utf8',
				stdio: ['ignore', 'pipe', 'pipe']
			});
		} catch (e) {
			code = e.status;
			out = `${e.stdout ?? ''}${e.stderr ?? ''}`;
		}
		assert.equal(code, 1);
		assert.match(out, /SUPABASE_URL/);
		assert.match(out, /SUPABASE_SERVICE_ROLE_KEY/);
		assert.match(out, /SITE_URL/);
		assert.match(out, /user@example\.com/);
	});
});
