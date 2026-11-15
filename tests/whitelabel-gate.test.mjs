// White-Label launch gate — pins (2026-10-24 ticket, Joshua's lead grant
// via Main). The $99 White-Label checkout stays closed until the
// whitelabel_launch flag flips (FEATURE_WHITELABEL_LAUNCH env override /
// feature_flags row). The gate already stands at every layer in code;
// these pins keep it standing — a future edit that reopens the checkout
// while the flag is off fails the suite instead of shipping.
// Layers pinned:
//   1. features.js — the flag constant + env override name of record.
//   2. Signup ACTION — the server refuses plan=whitelabel while the flag
//      is off, and the refusal sits BEFORE any Stripe session creation.
//   3. Signup PAGE — the White-Label card renders disabled ("coming
//      soon") while the flag is off.
//   4. Landing — the price claim + "Choose White-Label" CTA render only
//      inside the whitelabelLive branch; the flag-off branch carries the
//      roadmap wording instead.
//   5. Settings plan change — White-Label is never selectable in-app
//      (waitlist posture, product decision 2026-09-30).
// Windows rule (deploy #9): fs paths derive via fileURLToPath only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const read = (rel) => readFileSync(path.join(SRC, rel), 'utf8');

test('features.js: the launch flag constant and env override are the names of record', () => {
	const s = read('lib/features.js');
	assert.match(s, /FLAG_WHITELABEL_LAUNCH\s*=\s*'whitelabel_launch'/);
	assert.match(s, /\[FLAG_WHITELABEL_LAUNCH\]:\s*'FEATURE_WHITELABEL_LAUNCH'/);
});

test('signup action: whitelabel is refused while the flag is off, before Stripe is touched', () => {
	const s = read('routes/signup/+page.server.js');
	const gate = s.indexOf("planKey === 'whitelabel'");
	assert.ok(gate > -1, 'the whitelabel refusal exists in the signup action');
	const gateBlock = s.slice(gate, gate + 400);
	assert.match(gateBlock, /isFeatureEnabled\(FLAG_WHITELABEL_LAUNCH\)/, 'the refusal checks the launch flag');
	assert.match(gateBlock, /White-Label is coming soon/, 'the refusal carries the coming-soon message');
	// Checkout creation lives in $lib/signupCheckout.js (Fix 1 extraction);
	// the gate must still run before the action invokes it.
	const stripe = s.indexOf('createSignupCheckout({');
	assert.ok(stripe > -1 && gate < stripe, 'the refusal runs before any checkout session is created');
});

test('signup page: the whitelabel card is disabled while the flag is off', () => {
	const s = read('routes/signup/+page.svelte');
	assert.match(s, /comingSoon\s*=\s*key === 'whitelabel' && !whitelabelLive/, 'comingSoon derives from the flag');
	assert.match(s, /disabled={comingSoon}/, 'the plan radio is disabled in the coming-soon state');
	assert.match(s, /comingSoon \? 'Coming soon'/, 'the card shows Coming soon instead of a sellable tagline');
});

test('landing: the whitelabel CTA and price claims render only when the flag is on', () => {
	const server = read('routes/+page.server.js');
	assert.match(server, /whitelabelLive\s*=\s*await isFeatureEnabled\(FLAG_WHITELABEL_LAUNCH\)/);
	const page = read('routes/+page.svelte');
	const cta = page.indexOf('Choose White-Label');
	assert.ok(cta > -1, 'the Choose White-Label CTA exists');
	const gateIf = page.lastIndexOf('{#if data.whitelabelLive}', cta);
	assert.ok(gateIf > -1 && gateIf < cta, 'the CTA sits inside the whitelabelLive branch');
	assert.match(page, /Custom domain — on the roadmap/, 'flag-off branch carries the roadmap wording, not the live claim');
});

test('landing: the custom-domain line is roadmap-only in BOTH flag states (landmine pin, 2026-10-27)', () => {
	const page = read('routes/+page.svelte');
	// Flag-on render must NOT contain the live custom-domain claim anywhere:
	// the string is gone from the page source entirely, so no render state
	// (flag on or off) can produce it. Custom domains are not in this launch.
	assert.doesNotMatch(page, /Custom domain for your client portal/, 'the live custom-domain claim exists nowhere in the landing source');
	// The roadmap line renders unconditionally (outside the flag branch).
	assert.match(page, /<li>Custom domain — on the roadmap<\/li>/, 'the roadmap line is the only domain line');
	// Flag-on MUST contain the purchase CTA: the /signup?plan=whitelabel
	// anchor sits inside the whitelabelLive branch.
	const href = page.indexOf('href="/signup?plan=whitelabel"');
	assert.ok(href > -1, 'the whitelabel signup href exists');
	const gateIf = page.lastIndexOf('{#if data.whitelabelLive}', href);
	assert.ok(gateIf > -1 && gateIf < href, 'the purchase CTA sits inside the whitelabelLive branch');
});

test('settings: whitelabel is never selectable in the plan-change panel', () => {
	const s = read('routes/settings/+page.server.js');
	const block = s.indexOf('planAvailable');
	assert.ok(block > -1, 'planAvailable exists in the settings load');
	assert.match(s.slice(block, block + 300), /whitelabel:\s*false/, 'whitelabel stays unselectable in-app');
});
