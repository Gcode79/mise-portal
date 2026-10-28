// Hero hardening (2026-10-15, Joshua's orders from his live screenshot):
// 1) NAV CONTRAST — the approved off-center composition puts the bright
//    gold column behind Product/Pricing/Sign in; at the open phase the
//    .78-alpha links washed out (~1.6:1). Fix: a top scrim added as a
//    FIRST layer on .hero-scrim (the preview-2 horizontal layer is
//    untouched, in both the desktop and mobile rules) + the over-hero
//    plain links go full var(--cream) with a text shadow.
// 2) PLAYBACK HARDENING — preload=auto + a stall watchdog that nudges
//    play() (third nudge: one load() + play()), capped at 3 per page
//    load, and NEVER writes currentTime (the #116 seek-storm class
//    stays dead by construction).
// 3) TEXT-SIZE GUARD — text-size-adjust: 100% app-wide (theme.css).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const home = await read('../src/routes/+page.svelte');
const theme = await read('../src/lib/theme.css');

describe('hero hardening — nav contrast, playback, text size', () => {
	it('top scrim rides as an added first layer on .hero-scrim (desktop + mobile), preview-2 layer intact after it', () => {
		// AMENDED 2026-10-17 (Q3-4): the scrim color retired from raw
		// rgba(5, 7, 12, …) literals to the --scrim token (RGB triplet
		// 5, 7, 12 — same rendered color, both layers derive from it).
		// AMENDED 2026-10-27 (brand system): the token value is Midnight
		// (17, 17, 17) and the horizontal layers derive from the token
		// too — the derived form is what stays frozen now.
		assert.match(home, /--scrim: 17, 17, 17;/, 'the --scrim token carries the scrim color');
		const top = 'linear-gradient(180deg, rgba(var(--scrim), 0.78) 0, rgba(var(--scrim), 0.42) 52px, rgba(var(--scrim), 0) 118px)';
		assert.equal(home.split(top).length - 1, 2, 'top scrim present in both hero-scrim rules');
		assert.ok(home.includes(top + ', linear-gradient(90deg, rgba(var(--scrim), 0.78)'), 'desktop: horizontal layer follows, token-derived');
		assert.ok(home.includes(top + ', linear-gradient(90deg, rgba(var(--scrim), 0.88)'), 'mobile: strengthened layer follows, token-derived');
		assert.ok(!home.includes('rgba(5, 7, 12') && !home.includes('rgba(6, 8, 14'), 'no raw scrim literal remains');
	});
	it('over-hero plain links are full cream with a text shadow (the .btn keeps its own surface)', () => {
		assert.match(home, /nav\.topnav \.links a:not\(\.btn\) \{ color: var\(--cream\); text-shadow: 0 1px 2px rgba\(0, 0, 0, 0\.4\); \}/);
		assert.ok(!home.includes('rgba(245, 242, 236, 0.78)'), 'the washed-out link color is gone');
	});
	it('the watchdog exists with its caps — and the page never writes currentTime', () => {
		assert.ok(home.includes('setInterval'), 'watchdog timer present');
		assert.ok(home.includes('nudges >= 3'), 'hard cap: 3 nudges per page load');
		assert.ok(home.includes('hero.readyState >= 3'), 'stall condition requires missing data');
		assert.ok(home.includes('hero.load()'), 'third nudge reloads once');
		assert.ok(!/currentTime\s*=[^=>]/.test(home), 'NO seek writes anywhere in the page — the storm class stays dead');
	});
	it('NO reduced-motion gate on the video (Joshua, 2026-10-15: "Drop the gate — play the loop for everyone")', () => {
		assert.ok(!home.includes("matchMedia('(prefers-reduced-motion: reduce)')"), 'the JS gate is gone — every visitor takes the visibility path');
		assert.ok(!home.includes('rm-hold') && !home.includes('hero-poster'), 'the poster-hold layer is gone with the gate (no still path remains)');
		assert.ok(!home.includes('if (reduceMotion)'), 'no reduce branch in the video driver');
	});
	it('text-size guard is app-wide in theme.css', () => {
		assert.match(theme, /html \{\s+-webkit-text-size-adjust: 100%;\s+text-size-adjust: 100%;\s+\}/);
	});
});
