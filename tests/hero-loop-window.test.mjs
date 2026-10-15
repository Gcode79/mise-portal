// Hero loop presentation (2026-10-15): the hero's face is the PARTED
// composition (preview 2), never the sealed doors. Measured on
// static/videos/mise-vault-loop.mp4: the gold column stands at 5.5s and
// holds to 8.2s; the doors slam at ~8.25s and the loop's head (0-5s) is
// the sealed face. The hero video therefore starts at 5.5s and wraps
// back to 5.5s instead of 0, wears a parted-frame poster (its resting
// face under reduced motion / before playback), and the stage's vault
// video — which shares the asset — keeps its plain loop untouched.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const home = await read('../src/routes/+page.svelte');

describe('hero loop — the parted composition is the face', () => {
	it('the hero video carries the measured loop window + the parted poster', () => {
		assert.match(home, /<video class="hero-bg"[^>]*poster="\/images\/mise-vault-parted\.webp"[^>]*data-loop-start="5\.5" data-loop-end="8\.2"/);
	});
	it('exactly one video carries a loop window (the stage vault video is untouched)', () => {
		assert.equal((home.match(/data-loop-start/g) || []).length, 2, 'one attribute + the handler reference set'); // attr + filter mention below is dataset-based
		assert.equal((home.match(/data-loop-start="/g) || []).length, 1);
		assert.match(home, /<video class="vault-image"[^>]*poster="\/images\/mise-vault-paid-first\.webp"/);
	});
	it('the handler pins playback into the window (metadata, timeupdate, frame callback)', () => {
		assert.match(home, /v\.dataset\.loopStart/);
		assert.match(home, /addEventListener\('loadedmetadata', pin\)/);
		assert.match(home, /addEventListener\('timeupdate', pin\)/);
		assert.match(home, /requestVideoFrameCallback/);
		assert.match(home, /v\.currentTime = start/);
	});
	it('the parted poster asset exists', async () => {
		const st = await stat(fileURLToPath(new URL('../static/images/mise-vault-parted.webp', import.meta.url)));
		assert.ok(st.size > 10000, 'poster is a real image, not a stub');
	});
});
