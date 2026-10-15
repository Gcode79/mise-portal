// Hero playback (final spec, 2026-10-15): "show the opening vault on a
// loop." Measured on static/videos/mise-vault-loop.mp4: the sealed head
// runs to ~2.5s (lit seam only), the leaves FIRST SEPARATE at 3.0s
// (frame-verified), the open hold ends at 8.2s, and the doors slam at
// ~8.25s. The hero video loops the window [3.0, 8.2] — every cycle
// shows the doors parting and the sealed face never rests. The poster
// is a parted frame (the resting face before playback / under reduced
// motion). The stage's vault video shares the asset and keeps its
// plain loop + shared poster, untouched.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const home = await read('../src/routes/+page.svelte');
const lib = await read('../src/lib/loop-window.js');

describe('hero playback — the opening, on a loop', () => {
	it('the hero video carries the measured window + the parted poster', () => {
		assert.match(home, /<video class="hero-bg"[^>]*poster="\/images\/mise-vault-parted\.webp"[^>]*data-loop-start="3" data-loop-end="8\.2"/);
	});
	it('the composition is preview 3: video transform scale(1.22) translateX(11%)', () => {
		assert.match(home, /\.hero-bg \{[^}]*transform: scale\(1\.22\) translateX\(11%\);/);
	});
	it('exactly one video carries a loop window (the stage vault video is untouched)', () => {
		assert.equal((home.match(/data-loop-start="/g) || []).length, 1);
		assert.match(home, /<video class="vault-image"[^>]*poster="\/images\/mise-vault-paid-first\.webp"/);
	});
	it('the page delegates pinning to the loop-window lib on the windowed videos only', () => {
		assert.match(home, /import \{ attachLoopWindow \} from '\$lib\/loop-window\.js';/);
		assert.match(home, /vids\.filter\(\(v\) => v\.dataset\.loopStart\)\.forEach\(attachLoopWindow\)/);
	});
	it('the lib pins playback into the window (metadata, timeupdate, frame callback)', () => {
		assert.match(lib, /addEventListener\('loadedmetadata', pin\)/);
		assert.match(lib, /addEventListener\('timeupdate', pin\)/);
		assert.match(lib, /requestVideoFrameCallback/);
		assert.match(lib, /v\.currentTime = start/);
	});
	it('seek-storm discipline: never seek while seeking; a pending flag cleared on seeked gates pin()', () => {
		assert.match(lib, /if \(seekPending \|\| v\.seeking\) return;/);
		assert.match(lib, /seekPending = true;\s*v\.currentTime = start;/);
		assert.match(lib, /addEventListener\('seeked', \(\) => \{\s*seekPending = false;/);
	});
	it('the parted poster asset exists', async () => {
		const st = await stat(fileURLToPath(new URL('../static/images/mise-vault-parted.webp', import.meta.url)));
		assert.ok(st.size > 10000, 'poster is a real image, not a stub');
	});
});
