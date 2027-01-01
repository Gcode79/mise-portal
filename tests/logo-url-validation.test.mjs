// tests/logo-url-validation.test.mjs — audit item: logo_url was the
// one URL field stored raw (booking_url beside it already enforced
// https://). Both settings actions now trim, length-cap, and
// scheme-validate logo_url before it can reach an <img src> sink
// (login page brand, project sidebar).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

describe('logo_url validation at both write sites', () => {
	it('project page settings action validates scheme + length', async () => {
		const src = await readFile(new URL('../src/routes/project/[id]/+page.server.js', import.meta.url), 'utf8');
		assert.match(src, /const logo_url = \(formData\.get\('logo_url'\) \|\| ''\)\.toString\(\)\.trim\(\) \|\| null;/);
		assert.match(src, /logo_url\.length > 500/);
		assert.match(src, /Logo link must start with https:\/\//);
	});

	it('dashboard settings mirror validates identically', async () => {
		const src = await readFile(new URL('../src/routes/dashboard/[id]/settings/+page.server.js', import.meta.url), 'utf8');
		assert.match(src, /const logo_url = \(formData\.get\('logo_url'\) \|\| ''\)\.toString\(\)\.trim\(\) \|\| null;/);
		assert.match(src, /Logo link must start with https:\/\//);
	});

	it('no raw formData logo_url assignment remains in src', async () => {
		const { readdirSync, readFileSync } = await import('node:fs');
		const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
			e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
		for (const f of walk(new URL('../src', import.meta.url).pathname).filter((x) => x.endsWith('.js'))) {
			const t = readFileSync(f, 'utf8');
			assert.ok(!/const logo_url = formData\.get\('logo_url'\) \|\| null;/.test(t), `${f} still stores raw logo_url`);
		}
	});
});
