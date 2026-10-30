// Landing compression L2 (Joshua's approved sequence, 2026-10-14):
// .product + .vault + .vault-strip consolidate into ONE stateful
// stage — 3-tab stepper (Approve Contract -> Pay Invoice ->
// Auto-Unlock Vault) with a Studio | Client view pill. Step copy
// is the page's own, moved verbatim.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const home = await readFile(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');
const style = home.slice(home.indexOf('<style>'));
const stage = home.slice(home.indexOf('<section class="stage"'), home.indexOf('</section>', home.indexOf('<section class="stage"')));

describe('landing L2 — consolidation', () => {
	it('exactly one stage section; product/vault/strip sections gone', () => {
		assert.equal((home.match(/<section class="stage"/g) || []).length, 1);
		assert.ok(!home.includes('<section class="product"'));
		assert.ok(!home.includes('<section class="vault"'));
		assert.ok(!home.includes('vault-strip'));
		assert.ok(!home.includes('data-beat'));
		assert.ok(!home.includes('vaultBeat'));
	});
	it('the #product anchor survives on the stage (nav + footer link to it)', () => {
		assert.ok(home.includes('<section class="stage" id="product">'));
		assert.equal((home.match(/href="#product"/g) || []).length, 3, 'nav + footer + the hero “See how it works” CTA — hero-preview2 replication (Joshua, 2026-10-15)');
	});
	it('stepper carries the three brief labels in order', () => {
		const a = stage.indexOf('1. Approve Contract');
		const b = stage.indexOf('2. Pay Invoice');
		const c = stage.indexOf('3. Auto-Unlock Vault');
		assert.ok(a > 0 && b > a && c > b, 'labels ordered');
	});
	it('the Studio | Client pill flips one surface in place', () => {
		assert.ok(stage.includes('Studio View') && stage.includes('Client View'));
		assert.match(home, /let stageView = \$state\('studio'\)/);
	});
	it('CP-3 one-liner is verbatim in tab 3 (the stage lede)', () => {
		assert.ok(stage.includes('Lock finals in the vault — they release automatically when the client pays.'));
	});
	it('vault copy preserved: milestone line, vault note, closing line', () => {
		assert.ok(stage.includes('Split large projects into milestones — each payment unlocks the next batch.'));
		assert.ok(stage.includes('Vault locking is live now. Founding studios lock the 3% rate for life.'));
		assert.ok(stage.includes('You set the terms. The vault enforces them.'));
	});
	it('client actions are the shipped ones: Approve / Request Revision / Pay now / Download', () => {
		for (const label of ['>Approve<', '>Request Revision<', '>Pay now<', '>Download finals<']) {
			assert.ok(stage.includes(label), label);
		}
	});
	it('paying flips the invoice and releases the vault (state plumbing)', () => {
		assert.match(home, /let invoicePaid = \$state\(false\)/);
		assert.ok(stage.includes('invoicePaid = true; stageStep = 3'));
		assert.ok(stage.includes('class:paid={invoicePaid}'));
		assert.ok(stage.includes('class:active={invoicePaid}'));
	});
	it('vault video asset + poster ride along in tab 3', () => {
		assert.ok(stage.includes('/videos/mise-vault-loop.mp4'));
		assert.ok(stage.includes('/images/mise-vault-paid-first.webp'));
	});
});

describe('landing L2 — laws', () => {
	it('fixed desktop stage height: 550px at >=861px, auto below', () => {
		assert.match(style, /@media \(min-width: 861px\) \{ \.stage-surface \{ height: 550px; \} \}/);
	});
	it('touch targets: stepper tabs and pill buttons are >= 44px', () => {
		assert.match(style, /\.stage-tab \{ min-height: 44px;/);
		assert.match(style, /\.view-pill button \{ min-height: 44px;/);
	});
	it('green is spent only on success: --ok appears in the stage CSS only via the paid/released rules', () => {
		const stageCss = style.slice(style.indexOf('/* Landing stage (L2)'));
		const okUses = [...stageCss.matchAll(/var\(--ok\)/g)].length;
		assert.ok(okUses <= 3, `--ok uses in stage CSS: ${okUses}`);
		assert.match(stageCss, /\.pill-status\.paid \{[^}]*color: var\(--ok\)/);
		assert.match(stageCss, /\.vstate\.is-open\.active \{ border-color: var\(--ok-line\); \}/);
	});
	it('zero new hex: homepage hex census still at or below the audit count (35)', () => {
		// Was 57 after the baseline re-base for the Leak Check quiz block;
		// tightened to the measured 35 by the quiz hex cleanup (scoped
		// --mq-* tokens). See landing-l1 for the full note.
		const n = (home.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
		assert.ok(n <= 35, `homepage hex census ${n} <= 35`);
	});
	it('the steps icon rule is gone, and the stage CSS introduces no indigo', () => {
		assert.ok(!/\.icon \{/.test(style), 'steps .icon rule removed with the section');
		const stageCss = style.slice(style.indexOf('/* Landing stage (L2)'));
		assert.ok(!stageCss.includes('rgba(99, 102, 241'), 'stage CSS is indigo-free');
		assert.ok(!stageCss.includes('var(--indigo)'), 'stage CSS does not spend the brand gradient');
	});
	it('signup CTA census unchanged (4) and hero H1 verbatim', () => {
		// 3 -> 4 on 2026-10-29: the Leak Check quiz result CTA (#157).
		assert.equal((home.match(/href="\/signup"/g) || []).length, 4);
		assert.ok(home.includes('The client portal creative studios deserve.'), 'hero H1 verbatim — hero-preview2 replication (Joshua, 2026-10-15: the preview governs copy + composition; flat H1, no gradient span)');
	});
});
