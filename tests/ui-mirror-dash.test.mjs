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
		assert.match(dash, /<p class="da-title">\{userProfile\?\.studio_name \|\| 'Mise Portal'\}<\/p>/); // VH-3 (audit #4): wordmark demoted from h1 — Overview is the page's single H1
		assert.match(dash, /<span class="da-tab active" aria-current="page">Projects<\/span>/);
		// Labels follow the sidebar (Oct 31 consistency ruling): 'Vault', not 'Files'.
		for (const [hash, label] of [['#messages', 'Messages'], ['#invoices', 'Invoices'], ['#vault', 'Vault'], ['#agreements', 'Contracts']]) {
			assert.match(dash, new RegExp(`href=\{\`/project/\\$\\{activeProject\\.id\\}${hash}\`\\}>${label}<`), `${label} tab targets the featured project's ${hash} panel`);
		}
		assert.match(dash, /\.da-tab\.active \{[^}]*border-bottom: 2px solid var\(--accent\)/);
	});
	it('stat row: our four metrics, value-first, Collected is the solid hero', () => {
		assert.match(dash, /<div class="da-stat hero"><strong>\{formatMoney\(money\.paidCents\)\}<\/strong><p>Collected<\/p>/);
		assert.match(dash, /formatMoney\(money\.pendingCents \+ money\.overdueCents\)\}<\/strong><p>Outstanding<\/p>/);
		assert.match(dash, /money\.overdueCount\}<\/strong><p>Overdue<\/p>/);
		assert.match(dash, /formatMoney\(money\.recoveredCents\)\}<\/strong><p>Recovered by Mise<\/p>/);
		assert.match(dash, /\.da-stat\.hero \{ background: var\(--ok\); border-color: var\(--ok\); \}/);
	});
	it('insight cards are our action items with their real Review destination', () => {
		assert.match(dash, /insightItems = actionItems\.filter\(\(i\) => i\.type !== 'overdue_invoice'\)/); // Q2-2: per-invoice cards retired from the strip (Action required owns them); insight cards carry the rest
		assert.match(dash, /<a class="da-outline" href=\{`\/project\/\$\{item\.projectId\}`\}>Review<\/a>/);
	});
	it('Project Workspace: search bound to the same filter state, rows link direct (P1)', () => {
		assert.match(dash, /<h2>Project Workspace<\/h2>/);
		assert.doesNotMatch(dash, /da-search|<input type="search" bind:value=\{searchTerm\}/); // Q2-1: the sidebar search is the single home; the workspace input is removed
		assert.match(sidebar, /placeholder="Search projects…"/);
		assert.match(dash, /visibleProjects = \$derived\(\s*searchTerm\.trim\(\)/); // the list still filters from the sidebar-driven term (?q= seed)
		assert.match(dash, /<a class="da-row" href=\{`\/project\/\$\{p\.id\}`\}>/);
		assert.match(dash, /<a class="da-new" href="\/dashboard\/new" onclick={npTrigger}>\+ New project<\/a>/);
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
	it('with a project context, items deep-link its panels (pin amended 2026-11-03, F2 scope correction: no /dashboard fallback; the project group header carries the project destination)', () => {
		assert.match(sidebar, /label: 'Messages', href: `\$\{projectHref\}#messages`/);
		assert.match(sidebar, /label: 'Contracts', href: `\$\{projectHref\}#agreements`/);
		assert.doesNotMatch(sidebar, /label: 'Client Portal'/);
	});
});

describe('PR #75 — production-shape regressions', () => {
	it('the server emits a unique id per action item (both generators)', () => {
		assert.match(dashServer, /id: `inv-\$\{inv\.id\}`,\s*type: 'overdue_invoice'/);
		assert.match(dashServer, /id: `contract-\$\{c\.id\}`,\s*type: 'unsigned_contract'/);
	});
	it('the insight cards key on item.id — never on project+title', () => {
		assert.match(dash, /\{#each insightItems\.slice\(0, money && money\.overdueCount > 0 \? 3 : 4\) as item \(item\.id\)\}/); // Q2-2: strip iterates the de-duplicated insight list, still keyed on item.id
		assert.doesNotMatch(dash, /item\.projectId \+ item\.title/);
	});
	it('fixture: two overdue invoices, SAME project and SAME title, still key uniquely', () => {
		// The production shape that killed hydration on deploy #5: one
		// project, two overdue invoices whose titles coincide (both
		// "Invoice overdue" — null due dates), plus two sent contracts
		// whose title is constant by construction.
		const items = [
			{ id: 'inv-a1', type: 'overdue_invoice', title: 'Invoice overdue', projectId: 'p1' },
			{ id: 'inv-a2', type: 'overdue_invoice', title: 'Invoice overdue', projectId: 'p1' },
			{ id: 'contract-b1', type: 'unsigned_contract', title: 'Contract awaiting signature', projectId: 'p1' },
			{ id: 'contract-b2', type: 'unsigned_contract', title: 'Contract awaiting signature', projectId: 'p1' }
		];
		const keys = items.map((i) => i.id);
		assert.equal(new Set(keys).size, keys.length, 'every insight key is unique on production-shaped data');
		// The old key (projectId + title) collapses this fixture to 2:
		const oldKeys = items.map((i) => i.projectId + i.title);
		assert.ok(new Set(oldKeys).size < oldKeys.length, 'the old key demonstrably duplicates on this fixture');
	});
	it('theme.css defines --sky in NEITHER block (retired by the brand system, 2026-10-27)', async () => {
		const theme = await readFile(new URL('../src/lib/theme.css', import.meta.url), 'utf8');
		const lightAt = theme.indexOf("[data-theme='light']");
		assert.ok(lightAt > 0, 'light block present');
		assert.doesNotMatch(theme.slice(0, lightAt), /--sky:/);
		assert.doesNotMatch(theme.slice(lightAt), /--sky:/);
	});
});
