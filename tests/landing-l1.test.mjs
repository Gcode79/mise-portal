// Landing compression L1 (Joshua's approved sequence, 2026-10-14):
// .notfor slimmed to a two-column band, the .switch section removed,
// .final compressed into a row at desktop widths. Copy untouched —
// the pins below guard the audit's bindings inventory.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const home = await readFile(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');
const pricing = await readFile(new URL('../src/lib/pricing.js', import.meta.url), 'utf8');
const style = home.slice(home.indexOf('<style>'));

describe('landing L1 — structure', () => {
	it('the .switch section and its styles are gone', () => {
		assert.ok(!home.includes('<section class="switch"'), 'switch section removed');
		assert.ok(!/\.switch\s*\{/.test(style), 'switch CSS removed');
		assert.ok(!home.includes('Bring your mess'), 'switch copy removed with the section');
	});
	it('.notfor is a slim band: reduced padding + two-column grid at desktop', () => {
		assert.match(style, /\.notfor \{ padding: 1\.75rem 0;/);
		assert.match(style, /\.notfor \.wrap \{ display: grid; grid-template-columns: 0\.85fr 1\.15fr;/);
		assert.ok(home.includes("If you <em>like</em> the chaos, keep it."), 'notfor copy verbatim');
	});
	it('.final compresses to a row at desktop, stacked below', () => {
		// Facelift ruling (2026-10-21): .final is now the preview close —
		// new base rule; the desktop row compression below is unchanged.
		assert.match(style, /\.final \{ padding: 4\.5rem 0 5rem; border-top: 1px solid var\(--fx-line\); \}/);
		assert.match(style, /\.final \.wrap \{ display: flex; align-items: center; gap: 2\.5rem; text-align: left; \}/);
		assert.ok(home.includes('<div class="final-copy">'), 'final copy wrapper present');
		assert.ok(home.includes('You’re not buying software. You’re buying the end of chasing payments.'), 'close headline = the protected line (facelift ruling, 2026-10-21)');
		assert.ok(home.includes('Start the 7-day free trial — card required, cancel anytime.'), 'final lede verbatim');
	});
});

describe('landing L1 — bindings preserved (audit inventory)', () => {
	it('signup CTA census unchanged (4)', () => {
		// 3 -> 4 on 2026-10-29: the Leak Check quiz (#157) added its result
		// CTA (mq-cta) — a deliberate product addition, recorded here so the
		// census still catches any UNINTENDED change.
		assert.equal((home.match(/href="\/signup"/g) || []).length, 4);
	});
	it('hero H1 and the #pricing anchor survive', () => {
		assert.ok(home.includes('The client portal creative studios deserve.'), 'hero H1 verbatim — hero-preview2 replication (Joshua, 2026-10-15: the preview governs copy + composition; flat H1, no gradient span)');
		assert.ok(home.includes('id="pricing"'));
	});
	it('CP-1: no invented previews line anywhere', () => {
		assert.ok(!/file previews/i.test(home), 'homepage clean');
		assert.ok(!/file previews/i.test(pricing), 'pricing.js clean');
	});
	it('CP-2: pricing.js studio taglines untouched', () => {
		assert.ok(pricing.includes('For solo studios getting started'));
		assert.ok(pricing.includes('For growing studios'));
	});
	it('CP-3: the step-03 one-liner is verbatim (it moves in L2, unchanged)', () => {
		assert.ok(home.includes('Lock finals in the vault — your final files stay locked until you are paid.'));
	});
	it('hex ratchet for this file: census at or below the audit count (35)', () => {
		// Re-based 2026-10-29 (baseline repair) at 57 when the Leak Check
		// quiz block (#156/#157) landed styling itself in raw hexes.
		// Tightened the same day (quiz hex cleanup): the quiz block now
		// runs on scoped tokens (--mq-* defined once on .leakcheck), which
		// removed 22 raw hexes (29 CSS uses -> 9 definitions, 2 JS literals
		// -> var(--mq-selected)). Measured census after the cleanup: 35.
		const n = (home.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
		assert.ok(n <= 35, `homepage hex census ${n} <= 35`);
	});
	it('vault video asset still referenced', () => {
		assert.ok(home.includes('/videos/mise-vault-loop.mp4'));
	});
});

describe('landing — critical-path hero geometry (Register 24 load-state ticket, 2026-10-28)', () => {
	// The clearance between the absolute topnav and the hero's first line
	// must hold in the INITIAL layout, before the page CSS chunk arrives:
	// an inline <style> in <svelte:head> mirrors the geometry of the
	// component styles. Without it, a slow first paint sets the eyebrow
	// inside the nav band (measured y=88 mid-load vs y=237 settled).
	const head = home.slice(home.indexOf('<svelte:head>'), home.indexOf('</svelte:head>'));
	it('the head carries the critical geometry block', () => {
		assert.match(head, /<style>/);
		assert.match(head, /nav\.topnav \{ position: absolute; top: 0; left: 0; right: 0; z-index: 50;/);
		assert.match(head, /\.hero \{ position: relative; height: 96vh; min-height: 760px; overflow: hidden;/);
		assert.match(head, /\.hero-copy \{ position: absolute; left: 40px; top: 50%; transform: translateY\(-50%\); max-width: 620px; \}/);
	});
	it('the narrow floor rides along: the <=389px copy floor is mirrored', () => {
		assert.match(head, /@media \(max-width: 389px\) \{\s*\n\s*\.hero-copy \{ top: 0; bottom: 0; transform: none; display: flex; flex-direction: column; justify-content: center; justify-content: safe center; padding-top: 5rem; \}/);
	});
});
