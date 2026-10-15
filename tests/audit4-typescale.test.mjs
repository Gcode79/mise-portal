// Design audit #4 · VH-1 — type-scale tokenization. The interior type
// scale is ten named steps in theme.css (11/12/13/14/15/16/18/20/24/28px);
// every interior font-size at or under the 28px step is a token
// reference, and the retired fractional stops (the near-neighbor
// clusters 0.68/0.72, 0.78/0.8, 0.85, 0.9/0.95, 1.05/1.0625, 1.15, 1.2,
// 1.4/1.4375, 0.625) no longer appear as font sizes anywhere in scope.
// Scope: all of src except the homepage (display sizes out, per the
// register) — sizes above 28px are display numerals, also out.
// Windows rule (deploy #9): fs paths derive via fileURLToPath only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const RETIRED = ['0.625', '0.68', '0.72', '0.78', '0.8', '0.85', '0.9', '0.95', '1.05', '1.0625', '1.15', '1.2', '1.4', '1.4375'];

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const p = path.join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else if (p.endsWith('.svelte') || p.endsWith('.css')) out.push(p);
	}
	return out;
}

const files = walk(SRC).filter((p) => !p.endsWith(path.join('routes', '+page.svelte')));
const theme = readFileSync(path.join(SRC, 'lib', 'theme.css'), 'utf8');

describe('audit #4 · VH-1 type scale', () => {
	it('the scale tokens exist in theme.css with the spec values', () => {
		const steps = {
			'--text-2xs': '0.6875rem', '--text-xs': '0.75rem', '--text-sm': '0.8125rem',
			'--text-md': '0.875rem', '--text-base': '0.9375rem', '--text-lg': '1rem',
			'--text-2lg': '1.125rem', '--text-xl': '1.25rem', '--text-2xl': '1.5rem', '--text-3xl': '1.75rem'
		};
		for (const [tok, val] of Object.entries(steps)) {
			assert.ok(theme.includes(`${tok}: ${val};`), `${tok} defined at ${val}`);
		}
	});

	it('no interior font-size is a raw rem value at or under the 28px step', () => {
		for (const f of files) {
			const s = readFileSync(f, 'utf8');
			for (const m of s.matchAll(/font-size:\s*([0-9.]+)rem/g)) {
				assert.ok(parseFloat(m[1]) > 1.75, `${path.relative(SRC, f)}: raw font-size ${m[1]}rem should be a scale token`);
			}
		}
	});

	it('the retired cluster values appear as font sizes nowhere in scope', () => {
		for (const f of files) {
			const s = readFileSync(f, 'utf8');
			for (const v of RETIRED) {
				assert.ok(!new RegExp(`font-size:\\s*${v.replace('.', '\\.')}rem`).test(s), `${path.relative(SRC, f)} still uses retired ${v}rem`);
			}
		}
	});

	it('every token referenced as a font size is a defined scale step', () => {
		const defined = new Set([...theme.matchAll(/(--text-[a-z0-9-]+):/g)].map((m) => m[1]));
		for (const f of walk(SRC)) {
			const s = readFileSync(f, 'utf8');
			for (const m of s.matchAll(/font-size:\s*var\((--text-[a-z0-9-]+)\)/g)) {
				assert.ok(defined.has(m[1]), `${path.relative(SRC, f)} sizes text with undefined ${m[1]}`);
			}
		}
	});
});
