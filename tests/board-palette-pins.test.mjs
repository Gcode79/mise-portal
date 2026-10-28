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

	// Q3-3 (cycle 3, extended 2026-10-17): the emerald-500 HEX form was a
	// pin hole — the rgba form was scrubbed but #10B981 sat in the dead
	// dashboard/[id] style block untested. The second violet family
	// (#6c4cf1 / 108,76,241) was in NO scrub list, and project/[id]
	// carried two different --brand fallbacks for one property.
	it('Q3-3: no emerald-500 hex form (#10B981) anywhere in the interior', () => {
		for (const f of files) {
			const s = readFileSync(f, 'utf8');
			assert.ok(!/#10b981/i.test(s), `${path.relative(SRC, f)} carries #10B981`);
		}
	});

	it('Q3-3: the second violet family is gone — no #6c4cf1, no 108,76,241', () => {
		for (const f of files) {
			const s = readFileSync(f, 'utf8');
			assert.ok(!/#6c4cf1/i.test(s), `${path.relative(SRC, f)} carries #6c4cf1`);
			assert.ok(!/108,\s*76,\s*241/.test(s), `${path.relative(SRC, f)} carries violet rgba(108,76,241)`);
		}
	});

	it('Q3-3: one --brand fallback value across src — the scrubbed default', () => {
		// The scrubbed default itself changed with audit m-2 (2026-10-27):
		// indigo #6366f1 was off-palette; the one default is now Champagne
		// #C8A66A (src/lib/brandDefaults.js). The pin's law is unchanged —
		// exactly ONE fallback value, everywhere.
		for (const f of files) {
			const s = readFileSync(f, 'utf8');
			for (const m of s.matchAll(/var\(--brand,\s*(#[0-9a-fA-F]{3,8})\)/g)) {
				assert.equal(m[1].toLowerCase(), '#c8a66a', `${path.relative(SRC, f)} falls back to ${m[1]} for --brand`);
			}
		}
	});

	it('Q3-3: the --success-* hooks are defined in theme.css (both themes)', () => {
		const theme = readFileSync(path.join(SRC, 'lib', 'theme.css'), 'utf8');
		for (const hook of ['--success-bg', '--success-border', '--success-ink']) {
			const defs = theme.match(new RegExp(`${hook}:`, 'g')) ?? [];
			assert.ok(defs.length >= 2, `${hook} defined ${defs.length}x in theme.css (want dark + light)`);
		}
	});
});
