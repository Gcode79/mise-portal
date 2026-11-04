// F2 sidebar scope correction (2026-11-03) — studio-wide destinations
// are distinct from selected-project tools; the current project is
// named where its tools appear; nothing fakes a global view.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sidebar = readFileSync('src/lib/components/AppSidebar.svelte', 'utf8');
const dash = readFileSync('src/routes/dashboard/+page.svelte', 'utf8');
const project = readFileSync('src/routes/project/[id]/+page.svelte', 'utf8');

describe('F2 — sidebar scope', () => {
	it('one studio-wide entry: Dashboard; the duplicate Projects item is gone', () => {
		assert.match(sidebar, /const studioNav = \$derived\(\[\s*\{\s*key: 'dashboard', label: 'Dashboard', href: '\/dashboard'/);
		assert.doesNotMatch(sidebar, /label: 'Projects', href: '\/dashboard'/);
	});
	it('project tools exist only inside the project group — no /dashboard fallback remains', () => {
		assert.match(sidebar, /const projectNav = \$derived/);
		assert.doesNotMatch(sidebar, /projectId \? `\$\{projectHref\}#/);
		assert.doesNotMatch(sidebar, /label: '(Messages|Contracts|Invoices|Vault)', href: projectId/);
		assert.match(sidebar, /\{#if projectId\}/);
	});
	it('the group header names the project and links to it', () => {
		assert.match(sidebar, /projectName = null/);
		assert.match(sidebar, /<a href=\{projectHref\} class="sb-label sb-proj"[^>]*>\{projectName \?\? 'Current project'\}<\/a>/);
	});
	it('both callers that hold a project pass its name', () => {
		assert.match(dash, /projectName=\{activeProject\?\.project_name \?\? null\}/);
		assert.match(project, /projectName=\{data\.project\.project_name \?\? null\}/);
	});
	it('containment: the project-tool loop and the naming header sit INSIDE the {#if projectId} guard', () => {
		const g0 = sidebar.indexOf('{#if projectId}');
		const g1 = sidebar.indexOf('{/if}', g0);
		assert.ok(g0 > -1 && g1 > g0, 'guard block located');
		const inside = sidebar.slice(g0, g1);
		assert.match(inside, /\{#each projectNav as item\}/);
		assert.match(inside, /class="sb-label sb-proj"/);
		const studioLoop = sidebar.indexOf('{#each studioNav as item}');
		assert.ok(studioLoop > -1 && studioLoop < g0, 'studio loop renders before/outside the guard');
		assert.ok(!sidebar.slice(0, g0).includes('{#each projectNav'), 'no project loop outside the guard');
	});
	it('the G1 close set source markers remain present (aria-expanded binding, Escape handler, scrim element) — markers in source only; rendered drawer behavior is not proven by this test', () => {
		assert.match(sidebar, /aria-expanded=\{drawerOpen\}/);
		assert.match(sidebar, /if \(e\.key === 'Escape'\) closeDrawer\(\)/);
		assert.match(sidebar, /class="sb-scrim"/);
	});
});
