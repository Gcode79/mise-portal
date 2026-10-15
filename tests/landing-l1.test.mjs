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
		assert.match(style, /\.final \{ text-align: center; padding: 1\.75rem 0 2rem; \}/);
		assert.match(style, /\.final \.wrap \{ display: flex; align-items: center; gap: 2\.5rem; text-align: left; \}/);
		assert.ok(home.includes('<div class="final-copy">'), 'final copy wrapper present');
		assert.ok(home.includes('Start today with founding pricing — lock the 3% rate for life.'), 'final lede verbatim');
	});
});

describe('landing L1 — bindings preserved (audit inventory)', () => {
	it('signup CTA census unchanged (3)', () => {
		assert.equal((home.match(/href="\/signup"/g) || []).length, 3);
	});
	it('hero H1 and the #pricing anchor survive', () => {
		assert.ok(home.includes('The client portal <em class="grad">creative studios</em> deserve.'), 'hero H1 verbatim — live copy restored per the 2026-10-15 copy ruling (the mock governs composition only; the trial microline is its sole copy addition)');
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
		assert.ok(home.includes('Lock finals in the vault — they release automatically when the client pays.'));
	});
	it('hex ratchet for this file: census at or below the audit count (25)', () => {
		const n = (home.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
		assert.ok(n <= 25, `homepage hex census ${n} <= 25`);
	});
	it('vault video asset still referenced', () => {
		assert.ok(home.includes('/videos/mise-vault-loop.mp4'));
	});
});
