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
		const top = 'linear-gradient(180deg, rgba(5, 7, 12, 0.78) 0, rgba(5, 7, 12, 0.42) 52px, rgba(5, 7, 12, 0) 118px)';
		assert.equal(home.split(top).length - 1, 2, 'top scrim present in both hero-scrim rules');
		assert.ok(home.includes(top + ', linear-gradient(90deg, rgba(6, 8, 14, 0.78)'), 'desktop: horizontal layer follows, unchanged');
		assert.ok(home.includes(top + ', linear-gradient(90deg, rgba(6, 8, 14, 0.88)'), 'mobile: strengthened layer follows, unchanged');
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
	it('reduced motion holds the POSTER structurally: poster layer + rm-hold swap (a bare pause freezes a random frame)', () => {
		assert.ok(home.includes('<img class="hero-poster" src="/images/mise-vault-parted.webp"'), 'poster layer present with the parted still');
		assert.match(home, /:global\(\.hero\.rm-hold\) \.hero-poster \{ display: block; position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform: scale\(1\.22\) translateX\(11%\); \}/, 'poster layer geometry identical to the video');
		assert.match(home, /:global\(\.hero\.rm-hold\) \.hero-bg \{ visibility: hidden; \}/, 'video hidden under rm-hold');
		assert.ok(home.includes("classList.add('rm-hold')"), 'the reduce branch engages the hold');
	});
	it('text-size guard is app-wide in theme.css', () => {
		assert.match(theme, /html \{\s+-webkit-text-size-adjust: 100%;\s+text-size-adjust: 100%;\s+\}/);
	});
});
