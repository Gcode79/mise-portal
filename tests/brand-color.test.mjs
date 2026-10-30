// tests/brand-color.test.mjs
//
// W1-2: every project create/edit form carries a TYPEABLE brand-color
// field beside the picker, and every write path validates through the
// one shared rule (src/lib/brandColor.js) — an invalid hex fails the
// form visibly instead of silently landing as '#171717'.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { resolveBrandColor, BRAND_COLOR_ERROR } from '../src/lib/brandColor.js';

const fd = (entries) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(entries)) f.set(k, v);
	return f;
};

describe('resolveBrandColor', () => {
	it('the typed text field is authoritative over the picker', () => {
		assert.deepEqual(
			resolveBrandColor(fd({ brand_color_text: '#C8A66A', brand_color: '#171717' }), '#171717'),
			{ color: '#C8A66A' }
		);
	});
	it('empty text falls back to the picker value', () => {
		assert.deepEqual(
			resolveBrandColor(fd({ brand_color_text: '  ', brand_color: '#B8ADA0' }), '#171717'),
			{ color: '#B8ADA0' }
		);
	});
	it('both empty falls back to the caller default', () => {
		assert.deepEqual(resolveBrandColor(fd({}), '#171717'), { color: '#171717' });
	});
	it('lowercase and mixed-case hexes pass through as typed', () => {
		assert.deepEqual(resolveBrandColor(fd({ brand_color_text: '#c8a66a' }), '#171717'), { color: '#c8a66a' });
	});
	it('typed garbage fails loudly even when the picker holds a valid value', () => {
		assert.deepEqual(
			resolveBrandColor(fd({ brand_color_text: 'gold', brand_color: '#171717' }), '#171717'),
			{ error: BRAND_COLOR_ERROR }
		);
	});
	it('short hex and missing-hash forms are rejected (the settings rule: #RRGGBB only)', () => {
		assert.equal(resolveBrandColor(fd({ brand_color_text: '#abc' }), '#171717').error, BRAND_COLOR_ERROR);
		assert.equal(resolveBrandColor(fd({ brand_color_text: 'C8A66A' }), '#171717').error, BRAND_COLOR_ERROR);
	});
});

describe('W1-2 wiring — all four write paths share the rule', () => {
	const servers = {
		'../src/routes/dashboard/new/+page.server.js': 'create',
		'../src/routes/project/[id]/+page.server.js': 'updateProject',
		'../src/routes/dashboard/[id]/settings/+page.server.js': 'updateProject (retired UI, live action)',
		'../src/routes/admin/+page.server.js': 'create'
	};
	for (const [path, label] of Object.entries(servers)) {
		it(`${label} validates via resolveBrandColor`, () => {
			const src = readFileSync(new URL(path, import.meta.url), 'utf8');
			assert.match(src, /import \{ resolveBrandColor \} from '\$lib\/brandColor\.js'/);
			assert.match(src, /resolveBrandColor\(formData, '#171717'\)/);
			assert.ok(!/formData\.get\('brand_color'\) \|\| '#171717'/.test(src), 'the silent default is gone');
		});
	}
});

describe('W1-2 wiring — the live forms carry the typeable field', () => {
	const forms = [
		'../src/routes/dashboard/new/+page.svelte',
		'../src/routes/project/[id]/+page.svelte',
		'../src/routes/admin/+page.svelte'
	];
	for (const path of forms) {
		it(`${path.split('/').slice(-3, -1).join('/')} renders picker + text bound to one value`, () => {
			const src = readFileSync(new URL(path, import.meta.url), 'utf8');
			assert.match(src, /type="color"[^>]*name="brand_color"/);
			assert.match(src, /type="text"[^>]*name="brand_color_text"/);
			assert.match(src, /name="brand_color_text"\n?\s*bind:value|bind:value=\{[A-Za-z]+\}[^>]*\n[^<]*name="brand_color_text"|name="brand_color_text"[^>]*bind:value/);
		});
	}
	it('/settings keeps its original pattern (the reference implementation)', () => {
		const src = readFileSync(new URL('../src/routes/settings/+page.server.js', import.meta.url), 'utf8');
		assert.match(src, /brand_color_text/);
		assert.match(src, /Invalid brand color format/);
	});
});
