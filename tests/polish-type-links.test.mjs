// Design polish batch (Frontend Architect prescriptions, 2026-10-13):
// VH-1 type scale, VH-2 eyebrow contrast, AC-3 default-blue anchors.
// Closure evidence (computed styles from the real CSS) is in the PR;
// these pins hold the values so the scale can't drift back.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/routes/settings/+page.svelte', import.meta.url), 'utf8');
const login = readFileSync(new URL('../src/routes/login/+page.svelte', import.meta.url), 'utf8');
const signup = readFileSync(new URL('../src/routes/signup/+page.svelte', import.meta.url), 'utf8');
const home = readFileSync(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');
const project = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const cert = readFileSync(new URL('../src/routes/project/[id]/certificate/[contractId]/+page.svelte', import.meta.url), 'utf8');

describe('VH-1 — one page-title step: Montserrat 24px/700', () => {
	it('dashboard studio title is 24px (was 26)', () => {
		assert.match(dash, /.da-title \{ margin: 0; font-size: var\(--text-2xl\); font-weight: 700;/);
	});
	it("dashboard's second H1 demotes to the section step 20px/600", () => {
		assert.match(dash, /.welcome-header h1 \{ font-size: var\(--text-xl\); font-weight: 600;/);
	});
	it('settings title is Montserrat 24px/700 (was Georgia 36px)', () => {
		assert.match(settings, /\.settings-header h1 \{\s*font-family: 'Montserrat', sans-serif;\s*font-size: var\(--text-2xl\);/);
	});
	it('login and signup titles are 24px (were 28)', () => {
		assert.match(login, /\.login-title \{ font-size: var\(--text-2xl\); font-weight: 700;/);
		assert.match(signup, /\.signup-title \{ font-size: var\(--text-2xl\); font-weight: 700;/);
	});
});

describe('VH-2 — homepage eyebrows clear WCAG AA on white', () => {
	it('the eyebrow color is the per-theme Champagne token (AA in both themes)', () => {
		assert.match(home, /\.eyebrow \{[^}]*color: var\(--champ\);/);
	});
	it('the shared Champagne tokens replaced cyan/indigo (buttons/gradients keep them)', () => {
		// Premium V2 B1 (2026-12-18): #9A7B3F measured 3.3–3.5:1 as
		// eyebrow/kicker text on ivory — it never actually met this
		// block's AA purpose. Deepened to #6E5522 (≈6.2:1); the pin now
		// records the value that satisfies the AA claim above it.
		assert.match(home, /--champ: #6E5522;/);
	});
});

describe('AC-3 — no anchor renders UA-default blue', () => {
	it('View certificate takes the Sky link treatment', () => {
		assert.match(project, /\.cert-link \{ color: var\(--accent\); text-decoration: none; \}/);
		assert.match(project, /\.cert-link:hover \{ text-decoration: underline; \}/);
	});
	it('the certificate page defines its own btn-dark (the class existed only in the project page scope)', () => {
		assert.match(cert, /\.btn-dark \{[^}]*background: var\(--accent\); color: #06121f;/);
		assert.match(cert, /\.btn-ghost \{[^}]*color: var\(--ink-2\);/);
	});
	it('dashboard defines btn-ghost (the insight-card Review anchors used an undefined class)', () => {
		assert.match(dash, /\.btn-ghost \{[^}]*color: var\(--ink-2\);/);
		assert.match(dash, /.btn-ghost\.btn-sm \{ padding: 0\.375rem 0\.75rem; font-size: var\(--text-sm\); \}/);
	});
	it('settings defines btn-ghost and colors its sub-nav anchors', () => {
		assert.match(settings, /\.btn-ghost \{[^}]*color: var\(--ink-2\);/);
		assert.match(settings, /\.settings-sidebar a \{ color: var\(--ink-2\); text-decoration: none; \}/);
	});
});
