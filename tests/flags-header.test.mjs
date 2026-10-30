// tests/flags-header.test.mjs
//
// W1-3 (flags): the /admin/flags header must DERIVE its state claim
// from the page's own flag data. The defect: hard-coded "Both ship
// OFF" — written when the page listed two flags, false ever since the
// list grew to six and the first ones flipped ON (the rows directly
// below it showed ON pills). A static state claim above live data is
// the dynamic-binding defect in miniature: derive it or delete it.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/routes/admin/flags/+page.svelte', import.meta.url), 'utf8');

describe('flags header derives from flag data', () => {
	it('the false static claim is gone', () => {
		assert.ok(!page.includes('Both ship OFF'), 'hard-coded ship state removed');
		assert.ok(!/ship(s|ped)? OFF/i.test(page), 'no static ship-state claim of any wording');
	});
	it('the on-count is derived from data.flags', () => {
		assert.match(page, /\$derived\(data\.flags\.filter\(\(f\) => f\.enabled\)\.length\)/);
	});
	it('the header renders the derived count against the real total', () => {
		assert.match(page, /\{onCount\} of \{data\.flags\.length\} on\./);
	});
	it('the per-flag rows still render their own live state (unchanged)', () => {
		assert.match(page, /\{f\.enabled \? 'ON' : 'OFF'\}/);
	});
});
