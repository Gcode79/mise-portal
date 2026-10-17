// Deploy #24 — the CTA pills go fluid below 390px (Joshua, 2026-10-17:
// "Now it's just this pill that needs to be addressed"). Deploy #23
// scaled the title and the nav, but the pills kept fixed spec sizes, so
// their share of the screen grew as the screen narrowed — measured on
// the pre-fix build: hero pill 144px at every width (36.9% of 390px ->
// 69.9% of 206px), final pill 134.4px (65.2% at 206px), and the hero
// secondary + founding pills (193px / 203.4px fixed) wrapped to two
// lines at 206px. The fix lives entirely below 390px — the fluid rules
// sit inside a max-width: 389px block and the base rules are pinned
// UNCHANGED below so >=390px cannot drift.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const home = await read('../src/routes/+page.svelte');

const seg = (from, to) => {
	const a = home.indexOf(from);
	assert.ok(a >= 0, `marker present: ${from}`);
	const b = to ? home.indexOf(to, a) : home.length;
	assert.ok(b > a, `segment ends after it starts: ${from}`);
	return home.slice(a, b);
};
const pillBlock = () => seg('/* Deploy #24 — the CTA pills go fluid too', '/* Landing stage');

const HERO_RULE =
	'.hero-cta-pri, .hero-cta-sec { font-size: clamp(0.8125rem, 4.225vw, 1.03rem); padding: clamp(0.75rem, 3.59vw, 0.875rem) clamp(0.875rem, 7.18vw, 1.75rem); white-space: nowrap; }';
const FINAL_RULE =
	'.final .btn-pri, .founding-band .btn { font-size: clamp(0.8125rem, 3.897vw, 0.95rem); padding: clamp(0.75rem, 3.28vw, 0.8rem) clamp(0.875rem, 6.97vw, 1.7rem); white-space: nowrap; }';

describe('Deploy #24 — fluid CTA pills (<=389px only)', () => {
	it('the fluid rules sit inside a max-width: 389px block', () => {
		assert.ok(pillBlock().includes('@media (max-width: 389px)'), 'fluid pills are narrow-width only');
	});
	it('the hero pills scale with the viewport, capped at the spec size', () => {
		assert.ok(pillBlock().includes(HERO_RULE),
			'hero pri+sec: 4.225vw meets 1.03rem (16.48px) at ~390px, padding scales from the 14px/28px spec');
	});
	it('the final + founding pills scale with the viewport, capped at the spec size', () => {
		assert.ok(pillBlock().includes(FINAL_RULE),
			'final + founding: 3.897vw meets 0.95rem (15.2px) at ~390px, padding scales from the 12.8px/27.2px spec');
	});
	it('every treated label stays on one line (nowrap in both fluid rules)', () => {
		assert.ok(HERO_RULE.includes('white-space: nowrap') && FINAL_RULE.includes('white-space: nowrap'),
			'no treated pill may wrap its label');
	});
	it('the floors keep every treated pill >=44px tall at any width >=206px', () => {
		// Rendered line-height on both pill families measures 1.6 x font.
		// Worst case is the floors binding together: 13px font + 2 x 12px
		// vertical padding = 20.8 + 24 = 44.8px >= 44px touch floor.
		const fontFloorPx = 0.8125 * 16;
		const padVFloorPx = 0.75 * 16;
		assert.equal(fontFloorPx, 13, 'font floor is 13px in both fluid rules');
		assert.ok(HERO_RULE.includes('clamp(0.8125rem, 4.225vw') && FINAL_RULE.includes('clamp(0.8125rem, 3.897vw'),
			'both rules carry the 13px font floor');
		assert.ok(HERO_RULE.includes('clamp(0.75rem, 3.59vw') && FINAL_RULE.includes('clamp(0.75rem, 3.28vw'),
			'both rules carry the 12px vertical-padding floor');
		assert.ok(fontFloorPx * 1.6 + 2 * padVFloorPx >= 44, 'floored height clears the 44px touch floor');
	});
	it('the hero pill cannot exceed half of a 206px screen', () => {
		// "Get started" measures 88px of text at the 16.48px spec font;
		// text scales linearly with font-size. At 206px the font floor
		// (13px) binds and horizontal padding rides its vw term:
		// max(14px floor, 7.18vw = 14.79px). Width = 88 x 13/16.48 +
		// 2 x 14.79 = 99.0px <= 103px (50% of 206px), with margin —
		// the rendered pill measures 100.6px (48.8%).
		const padH = Math.max(0.875 * 16, (7.18 * 206) / 100);
		const w = (88 * 13) / 16.48 + 2 * padH;
		assert.ok(HERO_RULE.includes('clamp(0.875rem, 7.18vw, 1.75rem)'), 'hero horizontal padding: 14px floor, 7.18vw fluid');
		assert.ok(w <= 206 / 2, `hero pill at 206px is ${w.toFixed(1)}px <= 103px`);
	});
});

describe('Deploy #24 — >=390px is byte-identical', () => {
	it('the base pill rules are unchanged', () => {
		assert.ok(home.includes('.hero-cta-pri { background: var(--cream); color: var(--coal); border-radius: 999px; padding: 0.875rem 1.75rem; font-size: 1.03rem; }'),
			'hero primary base rule untouched (144px at spec)');
		assert.ok(home.includes('.hero-cta-sec { background: transparent; color: var(--cream); border: 1px solid rgba(245, 242, 236, 0.55); border-radius: 999px; padding: 0.875rem 1.75rem; font-size: 1.03rem; }'),
			'hero secondary base rule untouched');
		assert.ok(home.includes('.btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.5rem; text-decoration: none; font-weight: 600; font-size: 0.95rem; padding: 0.8rem 1.7rem; border-radius: 12px;'),
			'base .btn rule untouched (final/founding 134.4px / 203.4px at spec)');
	});
	it('the fluid caps equal the spec sizes, so the tier edge is continuous', () => {
		assert.ok(HERO_RULE.includes('1.03rem)') && HERO_RULE.includes('0.875rem) clamp(0.875rem, 7.18vw, 1.75rem)'),
			'hero caps = 1.03rem font, 0.875rem/1.75rem padding (the base values)');
		assert.ok(FINAL_RULE.includes('0.95rem)') && FINAL_RULE.includes('0.8rem) clamp(0.875rem, 6.97vw, 1.7rem)'),
			'final/founding caps = 0.95rem font, 0.8rem/1.7rem padding (the base values)');
	});
});

describe('Deploy #24 — token discipline', () => {
	it('the pill block introduces no new raw hex', () => {
		assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(pillBlock()), 'pill block is hex-free (ratchet holds)');
	});
});
