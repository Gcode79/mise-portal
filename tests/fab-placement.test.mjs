// FAB placement package (Joshua approved 2026-10-16, scope-corrected
// same day: "Just the copy for mobile and the two small add-ons"):
// P2 — the signup Studio card carries the featured treatment
// (MOST POPULAR ribbon, transposed from the landing's .plan.hot
// pattern in theme tokens) and the assurances row states
// "Card required upfront"; P3 — a receipts strip directly below
// the hero carries three checkable facts verbatim. The landing's
// existing copy is untouched — no headline assertions here by
// design (scope correction dropped the vault headline change).
// Scope addition (Joshua, 2026-10-16): the closing-section pricing
// stacking fix rides in this PR — one CSS rule, pinned below.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const home = await read('../src/routes/+page.svelte');
const signup = await read('../src/routes/signup/+page.svelte');

describe('FAB placement — P2 signup featured card + assurances', () => {
	it('the assurances row states Card required upfront alongside the existing items', () => {
		const row = signup.match(/<ul class="assurances">[\s\S]*?<\/ul>/)?.[0] ?? '';
		assert.ok(row.includes('Card required upfront'), 'the card-upfront assurance is present');
		assert.ok(row.includes('7-day free trial'), 'existing assurance kept');
		assert.ok(row.includes('No charge until it ends'), 'existing assurance kept');
		assert.ok(row.includes('Cancel anytime'), 'existing assurance kept');
	});
	it('the Studio card carries the MOST POPULAR featured treatment', () => {
		assert.ok(signup.includes("class:hot={key === 'studio'}"), 'the studio card takes the hot treatment');
		assert.ok(signup.includes('<span class="plan-tag">MOST POPULAR</span>'), 'the ribbon renders on the studio card');
		assert.match(signup, /\.plan-card\.hot \{[^}]*border-color: var\(--accent-line\);/, 'hot border is the accent-line token');
		assert.match(signup, /\.plan-card \.plan-tag \{[^}]*linear-gradient\(135deg, var\(--accent\), var\(--gold\)\)/, 'ribbon gradient is tokens only');
	});
	it('the signup additions introduce no new raw hex', () => {
		const added = signup.match(/\.plan-card\.hot \{[^}]*\}|\.plan-card \.plan-tag \{[^}]*\}/g) ?? [];
		assert.ok(added.length >= 2, 'the featured rules are present (hot border/glow, ribbon, mobile clearance)');
		for (const rule of added) assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(rule), `token-only rule: ${rule}`);
	});
});

describe('FAB placement — P3 receipts strip (add-on only)', () => {
	const strip = home.match(/<section class="receipts"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
	it('the strip exists and carries the three facts verbatim', () => {
		assert.ok(strip.length > 0, 'receipts section is present');
		assert.ok(strip.includes('Final files release only when the invoice is paid.'));
		assert.ok(strip.includes("Mise's 3% is charged only when a client pays — never before."));
		assert.ok(strip.includes('The full money loop — checkout to paid invoice — runs on real Stripe payments today.'));
	});
	it('the strip sits below the facelift sections, before the notfor section', () => {
		// Facelift ruling (2026-10-21): the perspective switcher is the
		// first section below the hero; the strip now follows the
		// facelift pair and still precedes the notfor section.
		const heroEnd = home.indexOf('</header>');
		const perspAt = home.indexOf('<section class="fx-persp"');
		const stripAt = home.indexOf('<section class="receipts"');
		const notforAt = home.indexOf('<section class="notfor"');
		assert.ok(heroEnd !== -1 && perspAt > heroEnd, 'the switcher follows the hero');
		assert.ok(stripAt > perspAt, 'strip follows the facelift sections');
		assert.ok(notforAt > stripAt, 'strip precedes the notfor section');
	});
	it('pricing fix (Joshua, 2026-10-16): the ≤860px Mobile block stacks the closing plans too', () => {
		// .closing .plans (0,2,0) outranked the Mobile .plans rule (0,1,0),
		// so the closing pricing block never stacked and its White-Label
		// card ran off-screen on phones (mobile census 2026-10-16).
		const mobile = home.match(/\/\* Mobile \*\/\s*@media \(max-width: 860px\) \{([\s\S]*?)\n\t\}/)?.[1] ?? '';
		assert.ok(mobile.length > 0, 'the Mobile block is found');
		assert.match(mobile, /\.closing \.plans[^{]*\{[^}]*grid-template-columns: 1fr;/, 'closing plans stack at ≤860px');
		assert.ok(home.includes('.closing .plans { grid-template-columns: repeat(3, 1fr); gap: 0.9rem; }'), 'the desktop closing layout is untouched');
	});
	it('the strip styles spend no raw hex (tokens only)', () => {
		const rules = home.match(/\.receipts \{[^}]*\}|\.receipts-row \{[^}]*\}|\.receipt \{[^}]*\}|\.receipt::before \{[^}]*\}/g) ?? [];
		assert.equal(rules.length, 4, 'all four strip rules are present');
		for (const rule of rules) assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(rule), `token-only rule: ${rule}`);
	});
});
