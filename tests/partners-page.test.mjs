// tests/partners-page.test.mjs
// The /partners page promises only what can be bought today (UI audit
// 2026-10-27, findings M-3 + M-4): monthly bounties only — annual
// checkout does not exist yet, so no annual rows and no annual framing
// anywhere on the page, meta descriptions included. The White-Label
// tier IS live, so the old "earns nothing until that tier launches"
// sentence is gone; the White-Label bounty row itself waits on Joshua's
// term ruling and stays a marked slot with no number.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync('src/routes/partners/+page.svelte', 'utf8');

describe('/partners page honesty (audit M-3 + M-4)', () => {
	it('no annual bounty is promised anywhere on the page', () => {
		assert.doesNotMatch(page, /annual/i);
		assert.doesNotMatch(page, /30%/);
	});
	it('the monthly bounty rows stand in plain numbers', () => {
		assert.match(page, /Solo monthly \(\$29\)<\/span><strong>\$58<\/strong>/);
		assert.match(page, /Studio monthly \(\$49\)<\/span><strong>\$98<\/strong>/);
		assert.match(page, /<strong>200%<\/strong> of their first monthly payment/);
	});
	it('the false White-Label sentence is gone; the row is a marked slot with no number', () => {
		assert.doesNotMatch(page, /until that tier launches/);
		assert.match(page, /WHITE-LABEL BOUNTY ROW: held/);
	});
	it('the payout terms in the fine print are unchanged', () => {
		assert.match(page, /One bounty per referred customer, ever\. Paid after 60 days of their paid subscription; refunded payments within 30 days are voided\./);
	});
});
