// tests/partners-page.test.mjs
// The /partners page tells the ratified bounty whole (Register item 24
// ticket, 2026-10-28 — supersedes the audit M-3 page treatment, which
// predated the ratification): BOTH bases stand in plain numbers —
// monthly at 200% of the first monthly payment, annual at 30% of the
// first annual payment, per Joshua's ratification of 2026-10-27
// (Solo $58/$87, Studio $98/$147, White-Label $198/$297). The
// White-Label tier IS live, so the old "earns nothing until that tier
// launches" sentence is gone (audit M-4).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync('src/routes/partners/+page.svelte', 'utf8');

describe('/partners page honesty (M-4 + ratified bounty, both bases)', () => {
	it('the monthly bounty rows stand in plain numbers', () => {
		assert.match(page, /Solo monthly \(\$29\)<\/span><strong>\$58<\/strong>/);
		assert.match(page, /Studio monthly \(\$49\)<\/span><strong>\$98<\/strong>/);
		assert.match(page, /<strong>200%<\/strong> of their first monthly payment/);
	});
	it('the annual bounty rows stand beside them, on the 30% basis', () => {
		assert.match(page, /<strong>30%<\/strong> of their first annual payment/);
		assert.match(page, /Solo annual \(\$290\)<\/span><strong>\$87<\/strong>/);
		assert.match(page, /Studio annual \(\$490\)<\/span><strong>\$147<\/strong>/);
		assert.match(page, /White-Label annual \(\$990\)<\/span><strong>\$297<\/strong>/);
	});
	it('the false White-Label sentence is gone; the White-Label row is live at $198', () => {
		assert.doesNotMatch(page, /until that tier launches/);
		assert.doesNotMatch(page, /WHITE-LABEL BOUNTY ROW: held/);
		assert.match(page, /White-Label monthly \(\$99\)<\/span><strong>\$198<\/strong>/);
	});
	it('the payout terms in the fine print are unchanged', () => {
		assert.match(page, /One bounty per referred customer, ever\. Paid after 60 days of their paid subscription; refunded payments within 30 days are voided\./);
	});
});
