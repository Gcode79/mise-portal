// Duplicate resize registration correction (2026-11-03): the dashboard
// segmented indicator's positionSeg was registered twice — a window
// addEventListener inside an $effect (with cleanup) AND a
// <svelte:window onresize>. One registration remains; behavior is
// unchanged (both called the same function on the same event).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync('src/routes/dashboard/+page.svelte', 'utf8');

describe('dashboard — single resize registration for positionSeg', () => {
	it('exactly one registration exists, and it is the effect one with cleanup', () => {
		const registrations =
			(dash.match(/addEventListener\('resize', positionSeg\)/g) || []).length +
			(dash.match(/onresize=\{positionSeg\}/g) || []).length;
		assert.equal(registrations, 1);
		assert.match(dash, /window\.addEventListener\('resize', positionSeg\);\s*return \(\) => window\.removeEventListener\('resize', positionSeg\);/);
	});
	it('the svelte:window element keeps its keyboard handler', () => {
		assert.match(dash, /<svelte:window onkeydown=\{npKey\} \/>/);
	});
});
