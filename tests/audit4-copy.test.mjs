// Design audit #4 cycle 1 — copy honesty + nomenclature: CP-1 (the
// pricing cards advertised a client-file-previews meter that does not
// exist anywhere in the product), CP-2 (the funnel locks to "studio"),
// CP-3 (vault copy de-duplicated), AC-6 (one success green).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const home = readFileSync(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');
const signup = readFileSync(new URL('../src/routes/signup/+page.svelte', import.meta.url), 'utf8');
const pricing = readFileSync(new URL('../src/lib/pricing.js', import.meta.url), 'utf8');

describe('audit #4 · copy', () => {
	it('CP-1: no pricing card advertises client file previews', () => {
		assert.ok(!/client file previews/.test(home));
		// The tiers still differentiate on real axes.
		// Storage lines derive from PLAN_VAULT_BYTES (PR-A, Deploy #20);
		// the values are pinned against config in tests/static-numerals.test.mjs.
		for (const real of ['{formatVaultCap(PLAN_VAULT_BYTES.solo)} file vault', '{formatVaultCap(PLAN_VAULT_BYTES.studio)} file vault', '{formatVaultCap(PLAN_VAULT_BYTES.whitelabel)} file vault']) assert.ok(home.includes(real), real);
	});

	it('CP-2: the funnel speaks studio, not agency', () => {
		assert.match(signup, /<h1 class="signup-title">Start your studio portal<\/h1>/);
		assert.match(pricing, /tagline: 'For solo studios getting started'/);
		assert.match(pricing, /tagline: 'For growing studios'/);
		assert.ok(!/For freelancers getting started|For growing agencies|Start your agency portal/.test(signup + pricing));
		// Plan data untouched: prices and limits ride along verbatim.
		for (const keep of ['price: 29', 'price: 49', 'price: 99', 'clientLimit: 5', 'clientLimit: 25']) assert.ok(pricing.includes(keep), keep);
	});

	it('CP-3: step 03 keeps the mechanic in one line; the stage vault tab owns the detail', () => {
		// L2 (landing compression): the one-liner moved verbatim into the
		// stage's Auto-Unlock Vault tab as its lede; text unchanged.
		assert.ok(home.includes('<p class="stage-lede">Lock finals in the vault — your final files stay locked until you are paid.</p>'));
		assert.ok(!home.includes('Split big projects into payment milestones'));
		assert.ok(home.includes('Split large projects into milestones — final files for each milestone release only when that invoice is paid.'));
	});

	it('AC-6: the vault release dot uses the one success green', () => {
		const dot = home.match(/\.vrelease i \{[^}]*\}/)?.[0] ?? '';
		assert.match(dot, /background: #4ade80;/);
		assert.ok(!home.includes('#34d399'));
	});
});
