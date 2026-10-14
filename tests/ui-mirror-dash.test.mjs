// tests/ui-mirror-dash.test.mjs
// Dashboard alignment (Joshua's look order, after P1): the dashboard
// mirror zone recomposes as the demo's surface 1 (mise-demo-spec) —
// the portal's Projects tab: workspace title + tab row (active tab
// underlined), a stat row whose first card is a solid hero, insight
// cards, and the Project Workspace list. Transpose rule: the demo
// supplies the composition; our metrics (Collected / Outstanding /
// Overdue / Recovered — the same money glance D1 used), our action
// items, and our projects supply the content. NEW-1 rides along: the
// sidebar's items get real destinations via the featured project.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const dash = await readFile(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
const dashServer = await readFile(new URL('../src/routes/dashboard/+page.server.js', import.meta.url), 'utf8');
const sidebar = await readFile(new URL('../src/lib/components/AppSidebar.svelte', import.meta.url), 'utf8');

describe('dashboard alignment — composition (demo surface 1)', () => {
	it('title + tab row: Projects active, the rest act on the featured project', () => {
		assert.match(dash, /<h1 class="da-title">\{userProfile\?\.studio_name \|\| 'Mise Portal'\}<\/h1>/);
		assert.match(dash, /<span class="da-tab active" aria-current="page">Projects<\/span>/);
		for (const [hash, label] of [['#messages', 'Messages'], ['#invoices', 'Invoices'], ['#vault', 'Files'], ['#agreements', 'Contracts']]) {
			assert.match(dash, new RegExp(`href=\{\`/project/\\$\\{activeProject\\.id\\}${hash}\`\\}>${label}<`), `${label} tab targets the featured project's ${hash} panel`);
		}
		assert.match(dash, /\.da-tab\.active \{[^}]*border-bottom: 2px solid var\(--sky\)/);
	});
	it('stat row: our four metrics, value-first, Collected is the solid hero', () => {
		assert.match(dash, /<div class="da-stat hero"><strong>\{formatMoney\(money\.paidCents\)\}<\/strong><p>Collected<\/p>/);
		assert.match(dash, /formatMoney\(money\.pendingCents \+ money\.overdueCents\)\}<\/strong><p>Outstanding<\/p>/);
		assert.match(dash, /money\.overdueCount\}<\/strong><p>Overdue<\/p>/);
		assert.match(dash, /formatMoney\(money\.recoveredCents\)\}<\/strong><p>Recovered by Mise<\/p>/);
		assert.match(dash, /\.da-stat\.hero \{ background: var\(--ok\); border-color: var\(--ok\); \}/);
	});
	it('insight cards are our action items with their real Review destination', () => {
		assert.match(dash, /actionItems\.slice\(0, 4\)/);
		assert.match(dash, /<a class="da-outline" href=\{`\/project\/\$\{item\.projectId\}`\}>Review<\/a>/);
	});
	it('Project Workspace: search bound to the same filter state, rows link direct (P1)', () => {
		assert.match(dash, /<h2>Project Workspace<\/h2>/);
		assert.match(dash, /<input type="search" bind:value=\{searchTerm\}/);
		assert.match(dash, /<a class="da-row" href=\{`\/project\/\$\{p\.id\}`\}>/);
		assert.match(dash, /<a class="da-new" href="\/dashboard\/new">\+ New project<\/a>/);
	});
	it("D1's cards + feeds are retired (the composition lives on the project Overview)", () => {
		assert.doesNotMatch(dash, /<h2>Recent Invoices<\/h2>|<h2>Vault Files<\/h2>|mirrorRecentInvoices|mirrorRecentFiles/);
		assert.doesNotMatch(dashServer, /mirrorRecentInvoices = \(recentInvs|mirrorRecentFiles = \(recentFiles/);
	});
});

describe('NEW-1 — the sidebar has real destinations', () => {
	it('the dashboard hands the sidebar its featured project', () => {
		assert.match(dash, /<AppSidebar\s+active="dashboard"\s+projectId=\{activeProject\?\.id\}/);
	});
	it('with a project context, items deep-link its panels; Client Portal is the project', () => {
		assert.match(sidebar, /label: 'Messages', href: projectId \? `\$\{projectHref\}#messages` : '\/dashboard'/);
		assert.match(sidebar, /label: 'Contracts', href: projectId \? `\$\{projectHref\}#agreements` : '\/dashboard'/);
		assert.match(sidebar, /label: 'Client Portal', href: projectHref/);
	});
});
