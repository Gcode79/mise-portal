// 4-Lens Board · Queue 1 (correctness & trust) + Q3-3 hex ratchet.
// Q1-2: the creation CTA is a sky primary, never the success green.
// Q1-3 (AC-7): settings' remaining indigo (rgba form) is Champagne-family.
// Q1-4: settings copy carries no static fee string — the founding
// badge derives from the same live takeRatePct the page renders.
// Q3-3: raw-hex ratchet — hex literals in component source may only
// decrease from the board census (164). Method: whole-file matches of
// #[0-9a-fA-F]{3,8} across src .svelte files, excluding the homepage
// (marketing surface) and theme.css (the token source itself).
// Windows rule (deploy #9): fs paths derive via fileURLToPath only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const dash = readFileSync(path.join(SRC, 'routes', 'dashboard', '+page.svelte'), 'utf8');
const settings = readFileSync(path.join(SRC, 'routes', 'settings', '+page.svelte'), 'utf8');

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const p = path.join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else out.push(p);
	}
	return out;
}

describe('board queue 1 · palette semantics + copy truth', () => {
	it('Q1-2: the New project CTA is the sky primary, not the success green', () => {
		const rule = dash.match(/\.da-new \{[^}]*\}/)?.[0] ?? '';
		assert.match(rule, /background: var\(--accent\)/);
		assert.ok(!rule.includes('--ok'), 'creation CTA must not use --ok');
		// The COLLECTED hero stat keeps --ok (financial value is lawful green).
		assert.match(dash, /\.da-stat\.hero \{[^}]*background: var\(--ok\)/);
	});

	it('Q1-3 (AC-7): no indigo tint remains in settings — frame, shadows, pulse (Champagne now)', () => {
		assert.ok(!settings.includes('99, 102, 241'), 'settings still carries indigo rgba');
		assert.match(settings, /\.membership \{[^}]*linear-gradient\(135deg, rgba\(200, 166, 106, 0\.55\), rgba\(200, 166, 106, 0\.06\)/);
		assert.match(settings, /50% \{ box-shadow: 0 4px 20px rgba\(200, 166, 106, 0\.55\); \}/);
	});

	it('Q1-4: the founding badge title derives from the live take rate', () => {
		// Amended 2026-11-01 (Joshua's Finding-4 ruling): the badge
		// still derives dynamically from backend configuration —
		// never a static string — but from the FOUNDING figure
		// (foundingPct, from data.foundingTakeRateBps), not the
		// effective rate: since the resolver went tier-first, the
		// effective rate for a founding White-Label studio is 2%
		// while the badge is a founding-status marker reading its
		// locked 3%. The 'derives, never hardcoded' law stands.
		assert.match(settings, /title="Your take rate is locked at \{foundingPct\}% for life\."/);
		assert.ok(!/locked at 3%/.test(settings), 'static fee string in settings copy');
		assert.match(settings, /Founding Studio · \{foundingPct\}% locked for life/);
	});

	it('single success green: the dashboard meta-dot shadow is the --ok family', () => {
		assert.match(dash, /\.meta-dot\.active \{ background: var\(--ok\); box-shadow: 0 0 8px rgba\(74, 222, 128, 0\.4\); \}/);
		assert.ok(!dash.includes('16, 185, 129'));
	});
});

describe('board Q3-3 · raw-hex ratchet', () => {
	// RATCHET HISTORY: ceiling 164 (cycle-2 board census) → 126
	// (2026-10-17, cycle-3 Q3-3: the dead dashboard/[id] style block —
	// unreachable since the route 303-redirects — carried 35 of the 161
	// literals the pin's method counted on main; deleting it lands the
	// census at 126. The ceiling only ever moves down.)
	it('hex literals in component source are at or below the board census (126)', () => {
		const files = walk(SRC).filter((p) => p.endsWith('.svelte') && !p.endsWith(path.join('routes', '+page.svelte')));
		let count = 0;
		for (const f of files) count += (readFileSync(f, 'utf8').match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).length;
		assert.ok(count <= 126, `hex census rose to ${count} (ratchet ceiling 126) — new styles must use theme tokens`);
	});
});
