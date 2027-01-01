// tests/logo-url-validation.test.mjs — logo_url reaches <img src>
// sinks (login page brand, project sidebar, public header), so every
// write site must trim, length-cap, and scheme-validate it before
// storage. Inventory (all form sites https-only; the token-authed
// zapier action keeps http/https but still caps length):
//   src/routes/project/[id]/+page.server.js        (workspace settings)
//   src/routes/dashboard/[id]/settings/+page.server.js (mirror)
//   src/routes/settings/+page.server.js            (studio-wide brand)
//   src/routes/dashboard/new/+page.server.js       (project creation)
//   src/routes/admin/+page.server.js               (admin creation)
//   src/routes/api/zapier/actions/create-project/+server.js (partner API)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (rel) => readFile(new URL(rel, import.meta.url), 'utf8');

describe('logo_url validation at every write site', () => {
	it('project page settings action validates scheme + length', async () => {
		const src = await read('../src/routes/project/[id]/+page.server.js');
		assert.match(src, /const logo_url = \(formData\.get\('logo_url'\) \|\| ''\)\.toString\(\)\.trim\(\) \|\| null;/);
		assert.match(src, /logo_url\.length > 500/);
		assert.match(src, /Logo link must start with https:\/\//);
	});

	it('dashboard settings mirror validates identically', async () => {
		const src = await read('../src/routes/dashboard/[id]/settings/+page.server.js');
		assert.match(src, /const logo_url = \(formData\.get\('logo_url'\) \|\| ''\)\.toString\(\)\.trim\(\) \|\| null;/);
		assert.match(src, /Logo link must start with https:\/\//);
	});

	it('studio-wide settings validates scheme + length', async () => {
		const src = await read('../src/routes/settings/+page.server.js');
		assert.match(src, /const logoUrl = \(formData\.get\('logo_url'\) \|\| ''\)\.toString\(\)\.trim\(\) \|\| null;/);
		assert.match(src, /logoUrl\.length > 500/);
		assert.match(src, /Logo URL must start with https:\/\//);
	});

	it('dashboard/new creation validates scheme + length (https-only)', async () => {
		const src = await read('../src/routes/dashboard/new/+page.server.js');
		assert.match(src, /logoUrl\.length > 500/);
		assert.match(src, /Logo link must start with https:\/\//);
		assert.ok(!src.includes('must start with http:// or https://'), 'creation form still allows http logos');
	});

	it('admin creation validates scheme + length (was stored raw)', async () => {
		const src = await read('../src/routes/admin/+page.server.js');
		assert.match(src, /const logoUrl = \(formData\.get\('logo_url'\) \|\| ''\)\.toString\(\)\.trim\(\) \|\| null;/);
		assert.match(src, /logoUrl\.length > 500/);
		assert.match(src, /Logo link must start with https:\/\//);
	});

	it('zapier create-project length-caps logo_url', async () => {
		const src = await read('../src/routes/api/zapier/actions/create-project/+server.js');
		assert.match(src, /logoUrl\.length > 500/);
		assert.match(src, /invalid_logo_url/);
	});

	it('no form site reads logo_url without the 500 cap + https guard', async () => {
		const { readdirSync, readFileSync } = await import('node:fs');
		const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
			e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
		for (const f of walk(new URL('../src', import.meta.url).pathname).filter((x) => x.endsWith('.js'))) {
			const t = readFileSync(f, 'utf8');
			if (!t.includes("formData.get('logo_url')")) continue;
			assert.ok(/\.length > 500/.test(t), `${f} reads logo_url without a length cap`);
			assert.ok(t.includes('^https:'), `${f} reads logo_url without an https scheme guard`);
			assert.ok(!/const logo_?[uU]rl = formData\.get\('logo_url'\);/.test(t), `${f} still stores raw logo_url`);
		}
	});
});
