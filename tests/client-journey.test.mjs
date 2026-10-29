// tests/client-journey.test.mjs
// Source pins for the client-journey fixes of the 2026-10-27 UI audit:
// M-5 (login wall branding), m-2 (one shared portal accent default),
// m-3 (404 primary action follows auth state), P-1 (disabled signup CTA
// contrast). The resolver's behavior is unit-tested in
// tests/login-brand.test.mjs; these pins weld the wiring.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(rel, 'utf8');
const loginServer = read('src/routes/login/+page.server.js');
const loginPage = read('src/routes/login/+page.svelte');
const header = read('src/lib/components/PublicHeader.svelte');
const projectServer = read('src/routes/project/[id]/+page.server.js');
const projectPage = read('src/routes/project/[id]/+page.svelte');
const settings = read('src/routes/settings/+page.svelte');
const errorPage = read('src/routes/+error.svelte');
const layoutServer = read('src/routes/+layout.server.js');
const signup = read('src/routes/signup/+page.svelte');

describe('M-5 — the login wall carries the studio brand from context', () => {
	it('the login load resolves context brand when no tenant brand exists', () => {
		assert.match(loginServer, /resolveContextBrand\(getAdminClient\(\), next\)/);
		assert.match(loginServer, /brandLogoUrl/);
	});
	it('the login page passes the brand to the header; the branded header shows no Mise mark', () => {
		assert.match(loginPage, /<PublicHeader brandName=\{data\?\.brandName\} brandLogoUrl=\{data\?\.brandLogoUrl\} \/>/);
		const brandedArm = header.split('{#if brandName}')[1]?.split('{:else}')[0] ?? '';
		assert.ok(brandedArm.length > 0, 'PublicHeader has a branded arm');
		assert.doesNotMatch(brandedArm, /mise-m-mark/);
		assert.match(brandedArm, /\{brandName\}/);
	});
});

describe('m-2 — one shared portal accent default', () => {
	it('the constant is Champagne and every default resolves through it', () => {
		assert.match(read('src/lib/brandDefaults.js'), /DEFAULT_BRAND_COLOR = '#C8A66A'/);
		assert.match(projectServer, /brandColor: project\.brand_color \|\| DEFAULT_BRAND_COLOR/);
		assert.match(projectPage, /brandColor: DEFAULT_BRAND_COLOR/);
		assert.match(settings, /brandColor \?\? DEFAULT_BRAND_COLOR/);
	});
	it('neither audited off-palette default survives anywhere in src defaults', () => {
		for (const [name, text] of [['project server', projectServer], ['project page', projectPage], ['settings', settings]]) {
			assert.doesNotMatch(text, /#EA580C/i, name);
			assert.doesNotMatch(text, /#6366F1/i, name);
		}
		assert.doesNotMatch(projectPage, /var\(--brand, #6366f1\)/);
		assert.match(projectPage, /var\(--brand, #C8A66A\)/);
	});
});

describe('m-3 — the 404 primary action follows auth state', () => {
	it('the root layout load exposes signedIn from locals', () => {
		assert.match(layoutServer, /signedIn: !!locals\.user/);
	});
	it('the error page makes Mise home the only door for signed-out visitors, Dashboard primary for members', () => {
		assert.match(errorPage, /page\.data\?\.signedIn === true/);
		const signedInArm = errorPage.split('{:else}')[0] ?? '';
		assert.match(signedInArm, /<a href="\/dashboard" class="btn-primary">Back to Dashboard<\/a>/);
		const signedOutArm = errorPage.split('{:else}')[1] ?? '';
		assert.match(signedOutArm, /<a href="\/" class="btn-primary">Mise home<\/a>/);
		// Register 24 ticket (2026-10-28): logged out, NO dashboard door
		// at all — the ghost button was a false door to the sign-in wall.
		assert.doesNotMatch(signedOutArm, /\/dashboard/);
	});
});

describe('P-1 — the disabled signup CTA is readable, not an opacity wash', () => {
	it('the disabled rule carries explicit colors and no opacity', () => {
		const rule = signup.match(/\.cta-btn:disabled \{[^}]*\}/)?.[0] ?? '';
		assert.ok(rule.length > 0);
		assert.doesNotMatch(rule, /opacity/);
		assert.match(rule, /background: var\(--surface-2\)/);
		assert.match(rule, /color: var\(--ink-2\)/);
	});
});
