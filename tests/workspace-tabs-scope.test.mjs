// Workspace tabs scope (2026-11-03) — the dashboard's Workspace tab
// row follows the active project; the row must NAME that project
// where its tools appear. Studio-wide (the Projects tab) stays
// outside the project guard; destinations are unchanged.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync('src/routes/dashboard/+page.svelte', 'utf8');
const navStart = dash.indexOf('<nav class="da-tabs"');
const navEnd = dash.indexOf('</nav>', navStart);
const nav = dash.slice(navStart, navEnd);
const guardStart = nav.indexOf('{#if activeProject}');
const guardEnd = nav.indexOf('{/if}', guardStart);
const guarded = nav.slice(guardStart, guardEnd);

describe('workspace tabs — scope honesty', () => {
	it('the nav names the selected project in its accessible label', () => {
		assert.match(nav, /aria-label=\{activeProject \? `Workspace · \$\{activeProject\.project_name\}` : 'Workspace'\}/);
	});
	it('the visible scope label and all four project tabs sit inside the activeProject guard', () => {
		assert.ok(guardStart > -1 && guardEnd > guardStart);
		assert.match(guarded, /<span class="da-tab-scope">\{activeProject\.project_name\}<\/span>/);
		for (const frag of ['#messages', '#agreements', '#invoices', '#vault'])
			assert.ok(guarded.includes(`href={\`/project/\${activeProject.id}${frag}\`}`), frag);
	});
	it('the studio-wide Projects tab stays outside the guard, unchanged', () => {
		const projectsTab = nav.indexOf('<span class="da-tab active" aria-current="page">Projects</span>');
		assert.ok(projectsTab > -1 && projectsTab < guardStart);
	});
	it('destinations preserved — the same four deep links, no invented aggregates', () => {
		const labels = [...dash.matchAll(/class="da-tab" href=\{`\/project\/\$\{activeProject\.id\}#\w+`\}>(\w+)</g)].map((m) => m[1]);
		assert.deepEqual(labels, ['Messages', 'Contracts', 'Invoices', 'Vault']);
	});
});
