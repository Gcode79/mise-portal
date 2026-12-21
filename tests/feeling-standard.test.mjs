// Feeling Standard build (2026-11-02) — the landing's motion layer +
// in-place destinations, pinned at source level. The mock-up Joshua
// passed (files/feeling-standard-mockup-20261102) is the spec; these
// pins keep the shipped page welded to it: one curve token, conducted
// reveals, entrance choreography, the ambient vault sequence, the
// simulator self-demonstration, the fee-math disclosure, and the three
// pop-out cards with G1's triple close and route fallbacks intact.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const page = readFileSync(path.join(root, '..', 'src', 'routes', '+page.svelte'), 'utf8');

describe('feeling standard · motion system', () => {
	it('reveals are the conducted form: rise 24px from 30% opacity on the house curve', () => {
		assert.match(page, /:global\(\.rv\) \{ opacity: 0\.3; transform: translateY\(24px\); \}/);
		assert.match(page, /:global\(\.rv-in\) \{ opacity: 1; transform: translateY\(0\); transition: opacity 0\.45s var\(--ease-cinema\), transform 0\.45s var\(--ease-cinema\)/);
	});

	it('entrance choreography: blur-rise display type + staged support rises', () => {
		assert.match(page, /\.enter-h \{ animation-name: blur-rise; animation-duration: 0\.9s; \}/);
		assert.match(page, /\.enter-s \{ animation-name: rise-soft; animation-duration: 1s; \}/);
		assert.match(page, /@keyframes blur-rise \{ from \{ opacity: 0; transform: translateY\(38px\); filter: blur\(10px\); \}/);
		assert.match(page, /class="enter enter-h" style="animation-delay:\.18s">The client portal creative studios deserve\./);
	});

	it('uses an interactive, labeled example instead of the ambient overlay', () => {
		const demo = readFileSync(path.join(root, '..', 'src', 'routes', 'VaultPreview.svelte'), 'utf8');
		assert.equal(page.split('<VaultPreview />').length, 2);
		assert.ok(!page.includes('class="vault-fx"'));
		for (const label of ['Sample project','Simulate payment','Reset demo','aria-live="polite"','Final files available','Final files locked']) assert.ok(demo.includes(label));
	});

	it('the payment simulator demonstrates itself on idle-in-view', () => {
		assert.match(page, /if \(!fxPaid\) fxPaid = true;/);
		assert.match(page, /\}, 1400\);/);
	});

	it('fee math reveals in place on the house curve, copy reflects plan-specific rates', () => {
		assert.match(page, /class="fee-math" class:open=\{feeMathOpen\}/);
		assert.match(page, /aria-expanded=\{feeMathOpen\}/);
		assert.match(page, /\.fee-math\.open \.fm-body \{ grid-template-rows: 1fr; \}/);
		assert.ok(page.includes('Mise charges a transaction fee only when a client pays — 3% on Solo and Studio, 2% on White-Label'));
	});
});

describe('feeling standard · pop-out cards (destinations find the user)', () => {
	it('every trigger keeps its route href as the fallback', () => {
		assert.match(page, /<a href="\/login" class="signin-link" onclick=\{\(e\) => cardTrigger\(e, 'signin'\)\}>Sign in<\/a>/);
		assert.match(page, /<a class="btn btn-pri btn-sm" href="\/signup" onclick=\{\(e\) => cardTrigger\(e, 'trial'\)\}>Get started<\/a>/);
		assert.match(page, /href="\/signup\?plan=solo" onclick=\{\(e\) => cardTrigger\(e, 'trial', 'solo'\)\}>Choose Solo<\/a>/);
		assert.match(page, /href="\/signup\?plan=studio" onclick=\{\(e\) => cardTrigger\(e, 'trial', 'studio'\)\}>Choose Studio<\/a>/);
		assert.match(page, /href="\/signup\?plan=whitelabel" onclick=\{\(e\) => cardTrigger\(e, 'trial', 'whitelabel'\)\}>Choose White-Label<\/a>/);
		assert.match(page, /href="#founding-watch" onclick=\{\(e\) => cardTrigger\(e, 'founding'\)\}>Get founding access<\/a>/);
	});

	it('modified clicks fall through to the route (no hijack)', () => {
		assert.match(page, /if \(e\.button !== 0 \|\| e\.metaKey \|\| e\.ctrlKey \|\| e\.shiftKey \|\| e\.altKey\) return;/);
	});

	it('G1 triple close: scrim click, global Esc, close control', () => {
		assert.match(page, /<div class="card-scrim" onclick=\{closeCard\} aria-hidden="true"><\/div>/);
		assert.match(page, /<svelte:window onkeydown=\{onCardKeydown\} \/>/);
		assert.match(page, /if \(!cardView\) return;\s+if \(e\.key === 'Escape'\) closeCard\(\);/);
		assert.equal((page.match(/class="card-x" onclick=\{closeCard\}/g) ?? []).length, 3);
	});

	it('sign-in card drives the real /login actions in place', () => {
		assert.match(page, /action="\/login\?\/googleAuth"/);
		assert.match(page, /formaction="\/login\?\/login"/);
		assert.match(page, /formaction="\/login\?\/createAccount"/);
		assert.match(page, /action="\/login\?\/verify"/);
	});

	it('trial card posts to the real /signup action with plan preselect + clickwrap', () => {
		assert.match(page, /action="\/signup\?\/signup"/);
		assert.match(page, /name="plan" value="studio" bind:group=\{cardPlan\}/);
		assert.match(page, /name="terms_agreed" bind:checked=\{cardAgreed\} required/);
		assert.match(page, /disabled=\{!cardAgreed\}>Continue to secure checkout<\/button>/);
	});

	it('founding card shares the in-page form handler (one form, two doors)', () => {
		assert.equal((page.match(/onsubmit=\{submitInterest\}/g) ?? []).length, 2);
	});

	it('reduced motion forces final states for every new layer', () => {
		assert.match(page, /\.enter \{ opacity: 1 !important;[^}]*animation: none !important; \}/);
		assert.ok(page.includes('@media(prefers-reduced-motion:reduce){.hero .hero-bg{visibility:hidden}'));
	});
});
