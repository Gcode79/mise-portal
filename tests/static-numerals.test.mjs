// Q3-2 static-numeral pin (cycle-3 board): the landing's fee/price/
// storage numerals and the Terms take-rate line are STATE-COPY — they
// must agree with the source config (PLANS in pricing.js,
// TAKE_RATE_BPS in billing.js, PLAN_VAULT_BYTES in vault.js), so a
// config change fails CI instead of silently falsifying public copy.
// Storage lines DERIVE from the constant (PR-A, Joshua's ruling:
// backend matches the site copy — caps are 100 GB / 500 GB / 2 TB);
// this pin asserts both the derivation and the values. EXCLUDED by
// the board's verdict: the founding-lock promise copy ("lock the 3%
// rate for life") — the numeral there IS the offer and is not
// derived or asserted here.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PLANS } from '../src/lib/pricing.js';
import { TAKE_RATE_BPS } from '../src/lib/billing.js';
import { PLAN_VAULT_BYTES, formatVaultCap } from '../src/lib/vaultCaps.js';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const home = await read('../src/routes/+page.svelte');
const vault = await read('../src/lib/vault.js');
const terms = await read('../src/routes/terms/+page.svelte');

describe('static numerals — public copy agrees with source config', () => {
	it('config carries the advertised truth (prices, take rates, caps)', () => {
		assert.equal(PLANS.solo.price, 29);
		assert.equal(PLANS.studio.price, 49);
		assert.equal(PLANS.whitelabel.price, 99);
		assert.equal(TAKE_RATE_BPS.standard, 300);
		assert.equal(TAKE_RATE_BPS.whitelabel, 200);
		assert.equal(formatVaultCap(PLAN_VAULT_BYTES.solo), '100 GB');
		assert.equal(formatVaultCap(PLAN_VAULT_BYTES.studio), '500 GB');
		assert.equal(formatVaultCap(PLAN_VAULT_BYTES.whitelabel), '2 TB');
	});
	it('vault.js re-exports the caps from the client-safe module (server imports keep working)', () => {
		assert.ok(vault.includes("export { PLAN_VAULT_BYTES, formatVaultCap } from './vaultCaps.js';"));
		assert.ok(home.includes("from '$lib/vaultCaps.js'"), 'the landing imports the caps from the client-safe module, never vault.js');
	});
	it('landing prices match PLANS (static numerals — audit m-1: no count-up, a frozen frame can never show a wrong price)', () => {
		for (const key of ['solo', 'studio', 'whitelabel']) {
			assert.ok(home.includes(`<span>$${PLANS[key].price}</span>`), `landing static price for ${key} = PLANS price ${PLANS[key].price}`);
		}
		assert.ok(!home.includes('use:countup'), 'no count-up action remains on the landing');
	});
	it('landing per-plan fee lines match TAKE_RATE_BPS', () => {
		assert.equal(home.split(`${TAKE_RATE_BPS.standard / 100}% fee when clients pay`).length - 1, 2, 'Solo + Studio fee lines at the standard rate');
		assert.ok(home.includes(`${TAKE_RATE_BPS.whitelabel / 100}% fee when clients pay`), 'White-Label fee line at the whitelabel rate');
	});
	it('the "About the 3%" arithmetic is true (fee on $5,000 at the standard rate)', () => {
		const fee = Math.round(5000 * (TAKE_RATE_BPS.standard / 10000));
		assert.ok(home.includes(`About the ${TAKE_RATE_BPS.standard / 100}%.`), 'heading carries the standard rate');
		assert.ok(home.includes(`On a $5,000 invoice at the 3% rate, Mise's fee is $${fee}`), `worked example = $${fee}`);
	});
	it('landing storage lines derive from PLAN_VAULT_BYTES — no literals remain', () => {
		for (const key of ['solo', 'studio', 'whitelabel']) {
			assert.ok(home.includes(`{formatVaultCap(PLAN_VAULT_BYTES.${key})} file vault`), `${key} storage line derives from the constant`);
		}
		assert.ok(!/\d+ (GB|TB) file vault/.test(home), 'no literal storage claims in the landing source');
	});
	it('Terms take-rate line matches TAKE_RATE_BPS', () => {
		assert.ok(terms.includes(`currently ${TAKE_RATE_BPS.standard / 100}% on Solo and Studio plans and ${TAKE_RATE_BPS.whitelabel / 100}% on`), 'Terms :58 agrees with billing config');
	});
});
