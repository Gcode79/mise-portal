// Hero playback (final spec, Joshua's order as stated repeatedly:
// "I want this video of the vault as a hero on a loop."): the hero
// video is the PLAIN NATIVE LOOP exactly as in hero-preview2.html —
// autoplay, muted, loop, playsinline, the full 9s cycle (sealed ->
// opening -> open -> slam -> repeat). The [3.0, 8.2] loop window
// (PR #115/#116's earlier commits) was an elaboration, never his
// specification, and is REMOVED: no handler seeks are ever issued,
// so the production seek-storm ceases to exist by construction.
// Kept from that build: the preview-3 transform, the preview-2
// overlay/copy/scrim, and the parted-frame poster.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const home = await read('../src/routes/+page.svelte');

describe('hero playback — the vault video, native loop', () => {
	it('the hero video is the plain native loop (autoplay muted loop playsinline)', () => {
		assert.match(home, /<video class="hero-bg" muted loop playsinline autoplay preload="metadata" poster="\/images\/mise-vault-parted\.webp"/);
	});
	it('no loop-window machinery remains: no data-loop attrs, no pinning handler, no lib', () => {
		assert.ok(!home.includes('data-loop-start'), 'no data-loop-start attribute');
		assert.ok(!home.includes('data-loop-end'), 'no data-loop-end attribute');
		assert.ok(!home.includes('attachLoopWindow'), 'no handler delegation');
		assert.ok(!home.includes('loop-window'), 'no lib import');
	});
	it('the composition is preview 3: video transform scale(1.22) translateX(11%)', () => {
		assert.match(home, /\.hero-bg \{[^}]*transform: scale\(1\.22\) translateX\(11%\);/);
	});
	it('the stage vault video keeps its own plain loop + shared poster, untouched', () => {
		assert.match(home, /<video class="vault-image" muted loop playsinline autoplay preload="metadata" poster="\/images\/mise-vault-paid-first\.webp"/);
	});
	it('the parted poster asset exists (the resting face before playback / under reduced motion)', async () => {
		const st = await stat(fileURLToPath(new URL('../static/images/mise-vault-parted.webp', import.meta.url)));
		assert.ok(st.size > 10000, 'poster is a real image, not a stub');
	});
});
