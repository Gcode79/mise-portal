// 4-Lens Board · Queue 2 (dashboard): Q2-1 one project search (the
// sidebar owns it; the workspace card's duplicate input is removed)
// and Q2-2 overdue de-duplication (Action required owns the per-
// invoice queue; the insight strip keeps an aggregate only).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
const sidebar = readFileSync(new URL('../src/lib/components/AppSidebar.svelte', import.meta.url), 'utf8');

describe('board queue 2 · dashboard', () => {
	it('Q2-1: exactly one project search — the sidebar\u2019s; the workspace input and its CSS are gone', () => {
		assert.ok(!dash.includes('da-search'));
		assert.match(sidebar, /type="search"[\s\S]*?placeholder="Search projects…"/);
		// The workspace list still filters from the shared term the sidebar drives via ?q=.
		assert.match(dash, /visibleProjects = \$derived\(\s*searchTerm\.trim\(\)/);
		assert.match(dash, /new URLSearchParams\(window\.location\.search\)\.get\('q'\)/);
	});

	it('Q2-2: the insight strip never renders a per-invoice card', () => {
		assert.match(dash, /insightItems = actionItems\.filter\(\(i\) => i\.type !== 'overdue_invoice'\)/);
		assert.match(dash, /\{#each insightItems\.slice\(0, money && money\.overdueCount > 0 \? 3 : 4\)/);
	});

	it('Q2-2: overdue appears in the strip only as an aggregate, anchored to Action required', () => {
		assert.match(dash, /<p class="da-insight-t">Overdue invoices<\/p>/);
		assert.match(dash, /\{money\.overdueCount\} unpaid — \{formatMoney\(money\.overdueCents\)\} outstanding/);
		assert.match(dash, /<a class="da-outline" href="#action-required">Review<\/a>/);
		assert.match(dash, /<section class="action-inbox" id="action-required" aria-label="Action required" use:reveal>/);
		// The queue itself is untouched: Action required still lists every item with its Review.
		assert.match(dash, /\{#each actionItems as item\}[\s\S]*?class="btn-ghost btn-sm">Review<\/a>/);
	});
});
