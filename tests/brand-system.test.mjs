// tests/brand-system.test.mjs
// The settled brand system, welded in (UI audit 2026-10-27, findings
// M-1 + M-2 + m-4; brand board of record 2026-10-26): Cormorant Garamond
// (display) + Montserrat (body/UI) are the only served faces; the tokens
// carry Midnight #111111 / Champagne #C8A66A / Ivory #F5F0E6 / Warm Stone
// #B8ADA0; the sky accent family and the old gold are gone from src; and
// form controls inherit the brand font (the UA default never leaks).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

/** @param {string} dir @returns {string[]} */
function walk(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		return e.isDirectory() ? walk(p) : [p];
	});
}
const SRC_FILES = walk(join(ROOT, 'src')).filter((f) => /\.(svelte|css|js)$/.test(f));
const srcText = (f) => readFileSync(f, 'utf8');

describe('brand type (audit M-1)', () => {
	it('the retired faces appear nowhere in src', () => {
		for (const f of SRC_FILES) {
			const t = srcText(f);
			assert.doesNotMatch(t, /Fraunces/, f);
			assert.doesNotMatch(t, /JetBrains/, f);
			assert.doesNotMatch(t, /['"]Inter['"]/, f);
			assert.doesNotMatch(t, /font-family: Inter,/, f);
		}
	});
	it('theme.css loads Cormorant Garamond + Montserrat, self-hosted', () => {
		const theme = read('src/lib/theme.css');
		assert.match(theme, /font-family: 'Cormorant Garamond';/);
		assert.match(theme, /font-family: 'Montserrat';/);
		assert.match(theme, /url\('\/fonts\/cormorant-garamond-normal\.woff2'\)/);
		assert.match(theme, /url\('\/fonts\/montserrat-normal\.woff2'\)/);
	});
	it('static/fonts holds exactly the four brand files', () => {
		const files = readdirSync(join(ROOT, 'static/fonts')).sort();
		assert.deepEqual(files, [
			'cormorant-garamond-italic.woff2',
			'cormorant-garamond-normal.woff2',
			'montserrat-italic.woff2',
			'montserrat-normal.woff2'
		]);
	});
	it('the layout base face is Montserrat', () => {
		assert.match(read('src/routes/+layout.svelte'), /font-family: 'Montserrat', -apple-system, sans-serif;/);
	});
});

describe('brand palette (audit M-2)', () => {
	it('the sky accent family and the old gold appear nowhere in src', () => {
		const sky = /7DD3FC|38BDF8|0EA5E9|0284C7|0369A1|125, 211, 252|14, 165, 233|2, 132, 199|99, 102, 241|D4A546|--sky/i;
		for (const f of SRC_FILES) assert.doesNotMatch(srcText(f), sky, f);
	});
	it('theme.css carries the four settled hexes as tokens', () => {
		const theme = read('src/lib/theme.css');
		assert.match(theme, /--bg: #111111;/);
		assert.match(theme, /--accent: #C8A66A;/);
		assert.match(theme, /--bg: #F5F0E6;/);
		assert.match(theme, /--stone: #B8ADA0;/);
	});
	it('the landing CTA gradient is Champagne-based (no cyan/indigo tokens)', () => {
		const landing = read('src/routes/+page.svelte');
		assert.doesNotMatch(landing, /--cyan|--indigo/);
		assert.match(landing, /\.btn-pri \{ background: linear-gradient\(135deg, var\(--champ-hi\), var\(--champ\)\)/);
	});
	it('the landing local ladder is Midnight/Ivory, not the old blue-black/blue-gray', () => {
		const landing = read('src/routes/+page.svelte');
		assert.match(landing, /--abyss: #111111;/);
		assert.match(landing, /--abyss: #F5F0E6;/);
		assert.doesNotMatch(landing, /070C14|0A1120|0C1322|F0F5FA|F6F8FC|E9EEF6|0D1520/);
	});
});

describe('form controls inherit the brand font (audit m-4)', () => {
	it('theme.css carries the global font:inherit rule', () => {
		assert.match(read('src/lib/theme.css'), /input, button, select, textarea \{ font: inherit; \}/);
	});
});

describe('the landing header mark follows its surface, not the theme', () => {
	it('the topnav pins the gold mark in the light theme (the hero is dark in both)', () => {
		const landing = read('src/routes/+page.svelte');
		assert.match(
			landing,
			/:root\[data-theme='light'\] nav\.topnav \.logo-mark-dark \{ display: inline-block; \}/
		);
		assert.match(
			landing,
			/:root\[data-theme='light'\] nav\.topnav \.logo-mark-light \{ display: none; \}/
		);
	});
});
