// Premium V2 · B1 — token-level WCAG 2.2 AA contrast regression.
//
// The defect class (BASELINES.md §2): axe reported color-contrast
// serious on /, /signup, /login — every node traced to a theme token
// VALUE, not a page rule. This test recomputes the ratios from the
// shipped theme.css / homepage scoped values (both themes) so a future
// token edit cannot silently re-break the floor: every text token must
// clear 4.5:1 on every flat background it legitimately sits on (the
// Q3-1 method — translucent text composited over the flat stops).
// Rendered proof is the axe run in the WS-B evidence; this test is the
// regression pin. Windows-portable: node fs only, paths via
// fileURLToPath.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const theme = readFileSync(path.join(ROOT, 'src/lib/theme.css'), 'utf8');
const home = readFileSync(path.join(ROOT, 'src/routes/+page.svelte'), 'utf8');

// --- color math (same linearization as board-q2q3-batch Q3-1) --------
function lin(c) {
	c /= 255;
	return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function lum(r, g, b) {
	return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function hexRgb(hex) {
	const n = parseInt(hex.slice(1), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function ratio(fgRgb, bgRgb) {
	const l1 = lum(...fgRgb);
	const l2 = lum(...bgRgb);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function over(fg, bgRgb) {
	// fg: [r,g,b,a] composited over an opaque bg
	const [r, g, b, a] = fg;
	return [
		a * r + (1 - a) * bgRgb[0],
		a * g + (1 - a) * bgRgb[1],
		a * b + (1 - a) * bgRgb[2]
	];
}

// --- token extraction --------------------------------------------------
function blockOf(css, selectorRe) {
	const m = css.match(selectorRe);
	assert.ok(m, `theme block not found: ${selectorRe}`);
	return m[1];
}
function token(block, name) {
	const m = block.match(new RegExp(`${name}:\\s*([^;]+);`));
	assert.ok(m, `token ${name} missing`);
	return m[1].trim();
}
function asColor(value) {
	// returns [r,g,b,a] for #hex or rgba()/rgb()
	if (value.startsWith('#')) return [...hexRgb(value), 1];
	const m = value.match(/rgba?\(([^)]+)\)/);
	assert.ok(m, `unparseable color: ${value}`);
	const parts = m[1].split(',').map((s) => parseFloat(s));
	return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
}

const darkBlock = blockOf(theme, /:root\s*\{([\s\S]*?)\n\}/);
const lightBlock = blockOf(theme, /:root\[data-theme='light'\]\s*\{([\s\S]*?)\n\}/);
const homeDark = blockOf(home, /\t:root \{([\s\S]*?)\n\t\}/);
const homeLight = blockOf(home, /:root\[data-theme='light'\] \{([\s\S]*?)\n\t\}/);

const AA = 4.5;
const LADDER = ['--bg', '--bg-soft', '--bg-raise'];

for (const [label, block] of [['dark', darkBlock], ['light', lightBlock]]) {
	describe(`B1 · theme text tokens clear AA (${label})`, () => {
		const bgs = LADDER.map((name) => [name, hexRgb(token(block, name))]);

		for (const name of ['--ink', '--ink-2', '--ink-3', '--ink-4']) {
			it(`${name} ≥ ${AA}:1 on the background ladder`, () => {
				const fg = asColor(token(block, name));
				for (const [bgName, bg] of bgs) {
					const r = ratio(over(fg, bg), bg);
					assert.ok(r >= AA, `${name} on ${bgName} = ${r.toFixed(2)}:1`);
				}
			});
		}

		for (const name of ['--accent-text', '--ok', '--warn', '--err', '--success-ink']) {
			it(`${name} ≥ ${AA}:1 on the background ladder`, () => {
				const fg = asColor(token(block, name));
				for (const [bgName, bg] of bgs) {
					const r = ratio(over(fg, bg), bg);
					assert.ok(r >= AA, `${name} on ${bgName} = ${r.toFixed(2)}:1`);
				}
			});
		}

		it('--accent-text is defined (the text-safe accent split exists)', () => {
			assert.ok(token(block, '--accent-text'));
		});
	});
}

describe('B1 · homepage scoped tokens clear AA', () => {
	for (const [label, block] of [['dark', homeDark], ['light', homeLight]]) {
		it(`--champ ≥ ${AA}:1 on --abyss/--abyss2 (${label})`, () => {
			const fg = asColor(token(block, '--champ'));
			for (const bgName of ['--abyss', '--abyss2']) {
				const bg = hexRgb(token(block, bgName));
				const r = ratio(over(fg, bg), bg);
				assert.ok(r >= AA, `--champ on ${bgName} = ${r.toFixed(2)}:1`);
			}
		});
		it(`footer tokens ≥ ${AA}:1 on --abyss (${label})`, () => {
			const bg = hexRgb(token(block, '--abyss'));
			for (const name of ['--foot-hi', '--foot-lo']) {
				const r = ratio(over(asColor(token(block, name)), bg), bg);
				assert.ok(r >= AA, `${name} = ${r.toFixed(2)}:1`);
			}
		});
	}

	it('the paper kicker ink clears AA on the paper card', () => {
		const m = home.match(/\.paper-kicker \{[^}]*color: rgba\(20, 22, 25, ([\d.]+)\)/);
		assert.ok(m, 'paper-kicker color not found');
		const paper = [250, 250, 250];
		const fg = over([20, 22, 25, parseFloat(m[1])], paper);
		assert.ok(ratio(fg, paper) >= AA, `paper-kicker = ${ratio(fg, paper).toFixed(2)}:1`);
	});

	it('text on the accent fill is coal, never the flipping --abyss', () => {
		assert.match(home, /\.stage-tab\.active \{[^}]*color: var\(--coal\);/);
	});

	it('accent-as-text surfaces use --accent-text', () => {
		const signup = readFileSync(path.join(ROOT, 'src/routes/signup/+page.svelte'), 'utf8');
		const login = readFileSync(path.join(ROOT, 'src/routes/login/+page.svelte'), 'utf8');
		assert.match(signup, /\.clickwrap a \{[^}]*color: var\(--accent-text\); text-decoration: underline;/);
		assert.match(signup, /\.fine-print a \{[^}]*color: var\(--accent-text\); text-decoration: underline;/);
		assert.match(login, /\.secondary-btn \{[^}]*color: var\(--accent-text\);/);
	});
});
