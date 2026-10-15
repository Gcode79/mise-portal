// 4-Lens Board · Q3-2 — palette absence pins, global. Zero indigo and
// zero retired greens across all interior source files (extends PR
// #93's dashboard-only pin to the whole interior). Scope: src
// .svelte/.css files except the homepage (marketing surface, whose
// --indigo brand gradient is out of scope by the AC-3 ruling).
// Named exclusion, per the same ruling: the #6366F1 BRAND-COLOR
// DEFAULTS (product data — a separate product question) in exactly
// four positions: the project page's branding fallback object + its
// var(--brand, …) fallback, and the settings branding default +
// color-input placeholder. Those literals are stripped before the
// scan; any OTHER indigo anywhere fails, and if a default's value
// ever changes, the strip misses and this pin fails loudly.
// Windows rule (deploy #9): fs paths derive via fileURLToPath only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const p = path.join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else if (p.endsWith('.svelte') || p.endsWith('.css')) out.push(p);
	}
	return out;
}

const files = walk(SRC).filter((p) => !p.endsWith(path.join('routes', '+page.svelte')));

function scrubbed(p) {
	let s = readFileSync(p, 'utf8');
	if (p.endsWith(path.join('project', '[id]', '+page.svelte'))) {
		s = s.replaceAll("brandColor: '#6366F1'", 'brandColor: BRAND_DEFAULT').replaceAll('var(--brand, #6366f1)', 'var(--brand, BRAND_DEFAULT)');
	}
	if (p.endsWith(path.join('routes', 'settings', '+page.svelte'))) {
		s = s.replaceAll("?? '#6366F1'", '?? BRAND_DEFAULT').replaceAll('placeholder="#6366F1"', 'placeholder="BRAND_DEFAULT"');
	}
	return s;
}

describe('board Q3-2 · global palette absence', () => {
	it('zero indigo (#6366F1 or rgba(99,102,241)) across the interior', () => {
		for (const f of files) {
			const s = scrubbed(f);
			assert.ok(!/#6366f1/i.test(s), `${path.relative(SRC, f)} carries indigo hex`);
			assert.ok(!/99,\s*102,\s*241/.test(s), `${path.relative(SRC, f)} carries indigo rgba`);
		}
	});

	it('one success green: no retired greens outside the --ok family', () => {
		for (const f of files) {
			const s = readFileSync(f, 'utf8');
			assert.ok(!/#34d399/i.test(s), `${path.relative(SRC, f)} carries #34d399`);
			assert.ok(!/52,\s*211,\s*153/.test(s), `${path.relative(SRC, f)} carries emerald-400 rgba`);
			assert.ok(!/16,\s*185,\s*129/.test(s), `${path.relative(SRC, f)} carries emerald-500 rgba`);
		}
	});
});
