// L5 (landing compression wave, closer): .story compresses to a
// ~24vh band IN-PAGE (Joshua's ruling: the story stays on `/`) with
// every line of its prose surviving; the footer trims to its
// essentials; and this file is the wave's BUDGET PIN — the section
// census + the source determinants of every section's measured
// height, so the page cannot silently re-inflate. Measured ceilings
// (PR-L5 ledger, 1440x900): hero ~708 · notfor 273 · stage 881 ·
// founding 105 · closing 1,406 · final 195 · story 222 · footer 197
// = 4,059px / 4.51 vp desktop; 7,041px / 8.34 vp mobile.
// Census amended 2026-10-16: the receipts strip (FAB placement P3,
// Joshua approved) is a seventh section riding directly under the
// hero — an approved add-on, not silent re-inflation; the wave's
// six sections keep their order beneath it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');

describe('L5 — story band, footer trim, budget lock', () => {
	it('section census: the facelift pair + the receipts strip + the wave’s six sections, in order, plus hero + one footer', () => {
		const sections = [...page.matchAll(/<section class="([a-z-]+)"/g)].map((m) => m[1]);
		// Facelift (2026-10-21): fx-persp + fx-how lead, below the hero.
		// 2026-10-29: the Leak Check quiz section (#157) sits directly under
		// the hero, ahead of the facelift pair — recorded, in order.
		assert.deepEqual(sections, ['leakcheck', 'fx-persp', 'fx-how', 'receipts', 'notfor', 'stage', 'founding', 'closing', 'final', 'story']);
		assert.ok(page.includes('<header class="hero">'));
		assert.equal(page.split('<footer>').length - 1, 1);
	});
	it('story band: every line of the story prose survives', () => {
		for (const s of [
			'WHY "MISE"',
			'Called <em>Mise</em> twice over.',
			'mise en place',
			'FRENCH · "everything in its place"',
			"The chef's discipline: every ingredient prepared, every tool ready, before the work begins. A portal where nothing is lost, scattered, or buried in an inbox.",
			'IRISH · "mish-eh" · "I / me"',
			"The word for self, for identity, for ownership. Your studio's space should never look like someone else's software — it should feel like yours.",
			'A portal where everything is in its place — <span class="grad">and it\'s unmistakably yours.</span>'
		]) assert.ok(page.includes(s), s.slice(0, 44));
		assert.equal(page.split('class="story-card"').length - 1, 2);
		assert.ok(page.includes('class="wrap story-band"'));
	});
	it('footer essentials all survive the trim', () => {
		for (const s of [
			'href="#product"', 'href="#pricing"', 'href="#story"',
			'href="/privacy"', 'href="/terms"',
			'mailto:hello@miseportal.com', 'mailto:support@miseportal.com',
			'https://www.instagram.com/miseportal/',
			'Everything in its place, unmistakably yours.',
			'&copy; 2026 Mise Portal. All rights reserved.',
			'Powered by Mise'
		]) assert.ok(page.includes(s), s);
	});
	it('BUDGET: the source determinants of section height stay at their compressed values', () => {
		for (const rule of [
			'.notfor { padding: 1.75rem 0;',
			'.stage-surface { height: 550px; }',
			'.founding { padding: 1.4rem 0; }',
			'.closing { padding: 3rem 0 3.5rem; }',
			'.final { padding: 4.5rem 0 5rem; border-top: 1px solid var(--fx-line); }', // facelift close (2026-10-21 ruling)
			'.story { padding: 1.1rem 0; }',
			'.story-head h2 { margin: 0; font-size: clamp(1.9rem, 3vw, 2.3rem); }',
			'footer { border-top: 1px solid rgba(200, 166, 106, 0.1); padding: 1.5rem 0 1.1rem; }'
		]) assert.ok(page.includes(rule), rule);
	});
});
