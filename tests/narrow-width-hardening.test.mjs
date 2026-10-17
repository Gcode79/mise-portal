// Deploy #23 — narrow-width hardening (Joshua, 2026-10-17: "sign in
// clashing with the Mise logo. The hero text is off page or to big
// for the page"). Production defects, measured 390→206: Sign in
// wrapped into the logo's zone at <=310px (nav min-content ~283px
// never shrank), and the centered hero copy slid up under the
// header at 206px (H1 top 29.5 vs header bottom 47.1) because the
// fixed 44px title never scaled. The fix lives entirely below
// 390px — every rule sits inside a max-width block, and the base
// rules are pinned UNCHANGED below so >=390px cannot drift.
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
const tier1 = () => seg('@media (max-width: 320px)', '@media (max-width: 240px)');
const tier2 = () => seg('@media (max-width: 240px)', '@media (max-width: 389px)');
const heroNarrow = () => seg('@media (max-width: 389px)', '/* Landing stage');

describe('Deploy #23 — nav fits narrow widths', () => {
	it('tier 1 (<=320px): Sign in can never wrap', () => {
		assert.ok(tier1().includes('.links .signin-link { white-space: nowrap; }'), 'signin nowrap in the <=320 block');
	});
	it('tier 1 (<=320px): the theme toggle steps aside, the share toggle is untouched by this rule', () => {
		assert.ok(tier1().includes('.links .theme-toggle:not(.share-toggle) { display: none; }'), 'only the theme toggle hides');
		assert.ok(tier1().includes('.links { gap: 0.5rem; }'), 'link gap tightens');
		assert.ok(tier1().includes('nav.topnav .brand span { font-size: 1rem; }'), 'wordmark eases to 1rem');
	});
	it('tier 2 (<=240px): the wordmark text steps aside, the logo mark stays', () => {
		assert.ok(tier2().includes('nav.topnav .brand span { display: none; }'), 'wordmark hidden <=240');
		assert.ok(tier2().includes('nav.topnav .brand img { width: 28px; height: 28px; }'), 'logo mark shrinks to 28px, never hidden');
		assert.ok(tier2().includes('.links .btn { padding-left: 0.6rem; padding-right: 0.6rem; }'), 'CTA takes its last padding trim');
	});
	it('the footer grid stacks at <=320px and its email links may break', () => {
		// The two-column footer grid pinned the same ~283px: the Contact
		// column's unbreakable addresses set a ~173px min-content track.
		assert.ok(tier1().includes('.foot-grid { grid-template-columns: 1fr; }'), 'footer stacks to one column');
		assert.ok(tier1().includes('.foot-col a { overflow-wrap: anywhere; }'), 'footer links may break');
	});
});

describe('Deploy #23 — hero floor + fluid title (<=389px only)', () => {
	it('the title scales with the viewport, capped at the spec 44px', () => {
		assert.ok(heroNarrow().includes('.hero-copy h1 { font-size: clamp(1.375rem, 11.3vw, 2.75rem); }'),
			'fluid clamp: 22px floor, 11.3vw meets 44px at ~390px, 2.75rem (44px) cap');
	});
	it('the copy takes a hard top floor taller than the header', () => {
		const block = heroNarrow();
		assert.ok(block.includes('padding-top: 5rem;'), '5rem (80px) top pad — the floor, taller than the 40px header');
		assert.ok(block.includes('display: flex; flex-direction: column;'), 'copy becomes a full-height flex column');
		assert.ok(block.includes('top: 0; bottom: 0; transform: none;'), 'centering transform retired inside the narrow block');
	});
	it('the base hero rules are unchanged — >=390px renders exactly as before', () => {
		assert.ok(home.includes('.hero-copy { position: absolute; left: 40px; top: 50%; transform: translateY(-50%); max-width: 620px; }'),
			'desktop centering untouched');
		assert.ok(home.includes('.hero-copy h1 { font-size: clamp(2.75rem, 5vw, 4rem);'),
			'base title clamp untouched (44px at 390, 64px desktop)');
	});
});

describe('Deploy #23 — token discipline', () => {
	it('the hardening blocks introduce no new raw hex', () => {
		const blocks = seg('/* Deploy #23 — narrow-width hardening.', '/* Landing stage');
		assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(blocks), 'narrow-width blocks are hex-free (ratchet holds)');
	});
});
