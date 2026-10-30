// tests/w1-3-audit.test.mjs
//
// W1-3 (operational-surfaces audit): every rate, cap, price, and state
// claim on the operational surfaces (admin / dashboard / project /
// settings / partners) derives from its config of record — or is not
// there. These pins guard the seven audit hits against regression:
//   1-3. /partners numbers derive from PLANS + affiliates.js constants.
//   4.   The unsourced "20% off their first year" claim is deleted
//        (no config backs it; the referral coupon env is unset in prod).
//   5.   Invite expiry/joins copy interpolates the lib defaults.
//   6.   The admin observatory's take fallback is TAKE_RATE_BPS.standard.
//   7.   Settings carries no "Coming soon — join the waitlist" claim.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const partners = read('../src/routes/partners/+page.svelte');
const project = read('../src/routes/project/[id]/+page.svelte');
const dashId = read('../src/routes/dashboard/[id]/+page.svelte');
const adminServer = read('../src/routes/admin/+page.server.js');
const settings = read('../src/routes/settings/+page.svelte');

describe('partners page derives (hits 1-3)', () => {
	it('imports the config of record and computes the table with the real rule', () => {
		assert.match(partners, /from '\$lib\/pricing\.js'/);
		assert.match(partners, /from '\$lib\/affiliates\.js'/);
		assert.match(partners, /commissionForAttribution\(p\.price \* 100, 'month'\)/);
		assert.match(partners, /commissionForAttribution\(p\.yearly \* 100, 'year'\)/);
	});
	it('no hand-typed bounty amounts or prices remain', () => {
		for (const lit of ['$58', '$98', '$198', '$87', '$147', '$297', '($29)', '($49)', '($99)', '($290)', '($490)', '($990)']) {
			assert.ok(!partners.includes(lit), `literal ${lit} is gone`);
		}
	});
	it('the day counts and percentages interpolate the affiliates constants', () => {
		assert.match(partners, /\{REF_COOKIE_DAYS\} days/);
		assert.match(partners, /\{PAYOUT_QUALIFY_DAYS\} days/);
		assert.match(partners, /\{CLAWBACK_DAYS\} days/);
		assert.match(partners, /\{BOUNTY_MONTHLY_PCT\}%/);
		assert.match(partners, /\{BOUNTY_ANNUAL_PCT\}%/);
	});
});

describe('unsourced claims deleted (hits 4 + 7)', () => {
	it('partners makes no 20%-off promise (no config source exists for it)', () => {
		assert.ok(!partners.includes('20% off'));
	});
	it('settings shows no waitlist claim for unselectable plans', () => {
		assert.ok(!settings.includes('join the waitlist'));
		assert.ok(!settings.includes('Coming soon'));
	});
});

describe('invite copy derives (hit 5)', () => {
	it('lib exports the defaults the API applies', () => {
		const lib = read('../src/lib/invites.js');
		assert.match(lib, /export const DEFAULT_TTL_DAYS = 14;/);
		assert.match(lib, /export const DEFAULT_MAX_USES = 5;/);
	});
	it('both pages interpolate them', () => {
		for (const [name, page] of [['project', project], ['dashboard/[id]', dashId]]) {
			assert.match(page, /from '\$lib\/invites\.js'/, name);
			assert.match(page, /\{DEFAULT_TTL_DAYS\} days/, name);
			assert.match(page, /\{DEFAULT_MAX_USES\} joins/, name);
			assert.ok(!page.includes('expire after 14 days and allow up to 5 joins'), name);
		}
	});
});

describe('admin observatory fallback derives (hit 6)', () => {
	it('uses TAKE_RATE_BPS.standard, no bare 300 fallback', () => {
		// W2-1 extraction (2026-10-30): the per-invoice take derivation moved
		// out of the admin server into src/lib/studioMoney.js, the ONE
		// derivation the observatory and the drill-down share. The rule this
		// pin protects is unchanged — the fallback names the constant, never
		// a bare 300 — it is now asserted where the derivation lives.
		const studioMoney = read('../src/lib/studioMoney.js');
		assert.match(studioMoney, /take_rate_bps \?\? TAKE_RATE_BPS\.standard/);
		assert.ok(!studioMoney.includes('?? 300'));
		assert.match(adminServer, /summarizeStudioInvoices\(studioInvoices\)/);
		assert.ok(!adminServer.includes('?? 300'));
	});
});
