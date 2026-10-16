// Stage media fill (2026-10-15, Joshua: "If we are going to run with
// our hero in that section at least fill the card"): the stage frame
// (.stage-surface) is a constant 550px on desktop; inside step 3 the
// vault video used to sit centered at its intrinsic 480x270 in a
// 500px-tall cell — dead bands above and below. Now the media column
// stretches and the video covers the full cell (cover, never
// stretch-to-fill). Mobile keeps the intrinsic 16:9 (stacked).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const home = await readFile(fileURLToPath(new URL('../src/routes/+page.svelte', import.meta.url)), 'utf8');

describe('stage media fill', () => {
	it('the stage frame is constant on desktop (550px at >=861px)', () => {
		assert.match(home, /@media \(min-width: 861px\) \{ \.stage-surface \{ height: 550px; \} \}/);
	});
	it('step 3 media column stretches and the video fills its cell', () => {
		assert.match(home, /@media \(min-width: 861px\) \{ \.mock-vault \{ grid-template-columns: 1\.05fr 0\.95fr; align-items: stretch; height: 100%; \} \.mock-vault \.vault-image \{ height: 100%; max-width: none; \} \}/);
	});
	it('the video covers, never distorts (object-fit: cover stands in the base rule)', () => {
		assert.match(home, /\.vault-image \{[^}]*object-fit: cover;/);
	});
});
