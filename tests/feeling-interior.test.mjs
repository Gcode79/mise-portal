// tests/feeling-interior.test.mjs
//
// Feeling Standard — interior PR-1 (foundation + shell + dashboard).
// Spec: the passed interior mock-up (plan §1/§2/§5 in
// goals/mise-portal-development/files/feeling-interior-mockup-20261102).
// These pins hold the load-bearing mechanics: the additive signature
// token, the shared reveal profile, the shell's conducted entrance and
// active marker, the mobile drawer with its G1 close set, the
// dashboard's conducted sections + scaleX meter, and the New Project
// pop-out card driving the real create action.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const theme = readFileSync('src/lib/theme.css', 'utf8');
const sidebar = readFileSync('src/lib/components/AppSidebar.svelte', 'utf8');
const dash = readFileSync('src/routes/dashboard/+page.svelte', 'utf8');

test('foundation: --ease-cinema token added beside both --ease-out scopes, values untouched', () => {
	assert.equal((theme.match(/--ease-cinema: cubic-bezier\(0\.22, 1, 0\.36, 1\);/g) || []).length, 2);
	assert.equal((theme.match(/--ease-out: cubic-bezier\(0\.23, 1, 0\.32, 1\);/g) || []).length, 2);
});

test('foundation: the shared interior reveal profile matches the landing profile exactly', () => {
	assert.match(theme, /\.rv \{ opacity: 0\.3; transform: translateY\(24px\); \}/);
	assert.match(theme, /\.rv-in \{ opacity: 1; transform: translateY\(0\); transition: opacity 0\.45s var\(--ease-cinema\), transform 0\.45s var\(--ease-cinema\); transition-delay: var\(--rv-delay, 0ms\); \}/);
	assert.match(theme, /@media \(prefers-reduced-motion: reduce\) \{\s*\.rv, \.rv-in \{ opacity: 1 !important; transform: none !important; transition: none !important; \}/);
});

test('shell: the sidebar conducts in — sb-rise on the curve; nav items carry no entrance stagger (pin amended 2026-11-03, audit design-integrity correction)', () => {
	assert.match(sidebar, /@keyframes sb-rise \{ from \{ opacity: 0; transform: translateY\(14px\); \} to \{ opacity: 1; transform: translateY\(0\); \} \}/);
	assert.doesNotMatch(sidebar, /\.sb-nav > \* \{ animation:/);
	assert.doesNotMatch(sidebar, /\.sb-nav > \*:nth-child\(\d+\) \{ animation-delay:/);
	assert.match(sidebar, /\.sb-usercard \{ animation: sb-rise 0\.6s var\(--ease-cinema\) 0\.68s both; \}/);
});

test('shell: the active marker conducts in and items press tactiley on the curve', () => {
	assert.match(sidebar, /\.sb-item\.active::before \{/);
	assert.match(sidebar, /animation: sb-marker 0\.45s var\(--ease-cinema\) both;/);
	assert.match(sidebar, /\.sb-item:active \{ transform: scale\(0\.985\); \}/);
	assert.match(sidebar, /\.sb-chev \{[^}]*transition: transform 0\.38s var\(--ease-cinema\);/);
});

test('shell: the mobile drawer exists with the full G1 close set', () => {
	assert.match(sidebar, /class="sb-burger"[^>]*onclick=\{\(\) => \(drawerOpen = true\)\}/);
	assert.match(sidebar, /class="sb-scrim"[^>]*onclick=\{closeDrawer\}/);
	assert.match(sidebar, /class="app-sidebar" bind:this=\{asideEl\} inert=\{!drawerOpen && mobileMq\} class:drawer-open=\{drawerOpen\}/); // amended 2026-11-03: the aside gained the modal set's ref + inert binding (drawer correction)
	assert.match(sidebar, /if \(e\.key === 'Escape'\) closeDrawer\(\);/);
	assert.ok((sidebar.match(/onclick=\{closeDrawer\}/g) || []).length >= 5, 'destination links close the drawer');
	assert.match(sidebar, /@media \(max-width: 900px\) \{\s*\.app-sidebar \{\s*transform: translateX\(-105%\);/);
	assert.match(sidebar, /\.app-sidebar\.drawer-open \{ transform: translateX\(0\); \}/);
	assert.doesNotMatch(sidebar, /@media \(max-width: 900px\) \{\s*\.app-sidebar \{ display: none; \}/);
});

test('dashboard: pane entrance rides the signature curve; sections conduct via the reveal action', () => {
	assert.match(dash, /\.fade-in-up \{ animation: fadeInUp 0\.45s var\(--ease-cinema\) forwards; \}/);
	assert.ok((dash.match(/use:reveal/g) || []).length >= 7, 'main sections carry use:reveal');
	assert.match(dash, /import \{ reveal \} from '\$lib\/actions\/reveal\.js';/);
});

test('dashboard: the onboarding meter fills via scaleX on view, gated on the reveal classes', () => {
	assert.match(dash, /class="onboarding-fill" style="--fill: \{steps\.length \? doneCount \/ steps\.length : 0\}"/);
	assert.match(dash, /\.onboarding-drive:global\(\.rv\) \.onboarding-fill \{ transform: scaleX\(0\); \}/);
	assert.match(dash, /\.onboarding-drive:global\(\.rv-in\) \.onboarding-fill \{ transform: scaleX\(var\(--fill, 0\)\); \}/);
	assert.match(dash, /transition: transform 1s var\(--ease-cinema\);/);
});

test('dashboard: New Project is an in-place card over the real create action (G1 + fallback)', () => {
	assert.match(dash, /action="\/dashboard\/new\?\/create"/);
	for (const field of ['name="project_name"', 'name="client_email"', 'name="brand_color"', 'name="logo_url"']) {
		assert.ok(dash.includes(field), `card carries the real field ${field}`);
	}
	assert.match(dash, /class="np-scrim"[^>]*onclick=\{npClose\}/);
	assert.match(dash, /class="np-x"[^>]*onclick=\{npClose\}/);
	assert.match(dash, /if \(e\.key === 'Escape' && npOpen\) npClose\(\);/);
	assert.match(dash, /if \(e\.metaKey \|\| e\.ctrlKey \|\| e\.shiftKey \|\| e\.altKey \|\| e\.button !== 0\) return;/);
	assert.match(dash, /<a class="da-new" href="\/dashboard\/new" onclick=\{npTrigger\}>/);
});
