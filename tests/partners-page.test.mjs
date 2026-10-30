// tests/partners-page.test.mjs
// The /partners page tells the ratified bounty whole (Register item 24
// ticket, 2026-10-28 — supersedes the audit M-3 page treatment, which
// predated the ratification): BOTH bases stand in plain numbers —
// monthly at 200% of the first monthly payment, annual at 30% of the
// first annual payment, per Joshua's ratification of 2026-10-27
// (Solo $58/$87, Studio $98/$147, White-Label $198/$297). The
// White-Label tier IS live, so the old "earns nothing until that tier
// launches" sentence is gone (audit M-4).
//
// W1-3 amendment (2026-10-30): the page no longer TYPES those numbers —
// it derives them from PLANS + commissionForAttribution. The weld
// therefore moves to the derivation: this file proves the rule still
// produces the ratified amounts from the live catalog, and that the
// page renders its rows from that rule (the rendered output is
// unchanged, dollar for dollar).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { PLANS, PLAN_ORDER } from '../src/lib/pricing.js';
import {
	commissionForAttribution,
	BOUNTY_MONTHLY_PCT,
	BOUNTY_ANNUAL_PCT,
	PAYOUT_QUALIFY_DAYS,
	CLAWBACK_DAYS
} from '../src/lib/affiliates.js';

const page = readFileSync('src/routes/partners/+page.svelte', 'utf8');

/** @param {'month'|'year'} interval @returns {Record<string, number>} */
const bountyByPlan = (interval) =>
	Object.fromEntries(
		PLAN_ORDER.map((k) => {
			const p = PLANS[k];
			const base = interval === 'month' ? p.price : p.yearly;
			return [k, commissionForAttribution(base * 100, interval) / 100];
		})
	);

describe('/partners page honesty (M-4 + ratified bounty, both bases)', () => {
	it('the monthly bounty rows stand in plain numbers', () => {
		// The weld: the rule over the live catalog yields the ratified amounts.
		assert.deepEqual(bountyByPlan('month'), { solo: 58, studio: 98, whitelabel: 198 });
		assert.equal(BOUNTY_MONTHLY_PCT, 200);
		// The page renders those rows from the rule, not from typed literals.
		assert.match(page, /\{#each monthlyRows as r\}/);
		assert.match(page, /\{r\.name\} monthly \(\$?\{r\.price\}\)<\/span><strong>\$\{r\.bounty\}<\/strong>/);
		assert.match(page, /<strong>\{BOUNTY_MONTHLY_PCT\}%<\/strong> of their first monthly payment/);
	});
	it('the annual bounty rows stand beside them, on the 30% basis', () => {
		assert.deepEqual(bountyByPlan('year'), { solo: 87, studio: 147, whitelabel: 297 });
		assert.equal(BOUNTY_ANNUAL_PCT, 30);
		assert.match(page, /\{#each annualRows as r\}/);
		assert.match(page, /\{r\.name\} annual \(\$?\{r\.price\}\)<\/span><strong>\$\{r\.bounty\}<\/strong>/);
		assert.match(page, /<strong>\{BOUNTY_ANNUAL_PCT\}%<\/strong> of their first annual payment/);
	});
	it('the false White-Label sentence is gone; the White-Label row is live at $198', () => {
		assert.doesNotMatch(page, /until that tier launches/);
		assert.doesNotMatch(page, /WHITE-LABEL BOUNTY ROW: held/);
		// White-Label is in the derived monthly table at the ratified $198.
		assert.equal(bountyByPlan('month').whitelabel, 198);
		assert.match(page, /\{#each monthlyRows as r\}/);
	});
	it('the payout terms in the fine print are unchanged', () => {
		// Same terms, now interpolated from the affiliates constants
		// (60 retained days; 30-day clawback) so they cannot drift.
		assert.equal(PAYOUT_QUALIFY_DAYS, 60);
		assert.equal(CLAWBACK_DAYS, 30);
		assert.match(
			page,
			/One bounty per referred customer, ever\. Paid after \{PAYOUT_QUALIFY_DAYS\} days of their paid subscription; refunded payments within \{CLAWBACK_DAYS\} days are voided\./
		);
	});
});
