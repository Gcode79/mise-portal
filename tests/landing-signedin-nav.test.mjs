// tests/landing-signedin-nav.test.mjs
//
// Auth-incident preparation candidate (2026-12-03): the landing page topnav
// must reflect an established session. The root layout load already computes
// signedIn from locals.user (src/routes/+layout.server.js); the landing page
// previously rendered "Sign in / Get started" unconditionally, so a signed-in
// user saw a signed-out page — the surface that produced the owner's original
// "no admin access" report. Contract: when data.signedIn is set, the topnav
// offers the dashboard state INSTEAD of the sign-in/get-started pair; when it
// is not set, the existing pair renders unchanged.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');
const layoutServer = await readFile(new URL('../src/routes/+layout.server.js', import.meta.url), 'utf8');

describe('landing topnav reflects the session', () => {
	it('the layout provides signedIn from the session user', () => {
		assert.match(layoutServer, /signedIn:\s*!!locals\.user/);
	});

	it('the topnav branches on data.signedIn', () => {
		assert.match(page, /\{#if data\.signedIn\}/);
	});

	it('the signed-in state offers the dashboard', () => {
		const branch = page.slice(page.indexOf('{#if data.signedIn}'), page.indexOf('{:else}'));
		assert.match(branch, /href="\/dashboard"/);
		assert.match(branch, /Go to dashboard/);
		assert.doesNotMatch(branch, /Sign in/);
	});

	it('the signed-out state keeps the existing pair', () => {
		const branch = page.slice(page.indexOf('{:else}'), page.indexOf('{/if}', page.indexOf('{:else}')));
		assert.match(branch, /signin-link/);
		assert.match(branch, /Get started/);
	});
});

describe('the four visitor classes (owner requirement, 2026-12-03)', () => {
	// The header receives ONLY the signedIn boolean — by design it cannot
	// distinguish client, agency, and administrator sessions, so it must
	// never represent privileges it cannot see. These tests pin that:
	// every authenticated class gets the identical, privilege-neutral
	// dashboard state, and no role-conditional rendering exists.
	it('the layout exposes no role to the landing page', () => {
		assert.doesNotMatch(layoutServer, /role/);
	});
	it('the page contains no role-conditional rendering and no admin link', () => {
		assert.doesNotMatch(page, /data\.role|ROLE_|locals\.user/);
		assert.doesNotMatch(page, /href="\/admin"/);
	});
	it('the signed-in branch is privilege-neutral for client, agency, and administrator alike', () => {
		const branch = page.slice(page.indexOf('{#if data.signedIn}'), page.indexOf('{:else}'));
		assert.doesNotMatch(branch, /Admin|Agency|Manage|Studio settings/);
		assert.match(branch, /Go to dashboard/);
	});
});
