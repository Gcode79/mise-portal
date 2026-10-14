// AC-2 — one Outstanding per dashboard. The legacy money strip printed
// formatMoney(money.pendingCents) as "Outstanding" (sent-only) while
// the mirror zone printed pending + overdue under the same label; on
// the QA data (two $1.00 overdue invoices) the same page said $0.00
// and $2.00. The strip is retired; the mirror's overdue-inclusive
// figure is the single survivor. The actions row (Manage billing /
// Export taxes / plan badge) is a different home and stays.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/routes/dashboard/+page.server.js', import.meta.url), 'utf8');

describe('AC-2 — the duplicated legacy stat cards are gone', () => {
	it('no money-strip markup or styles remain', () => {
		assert.doesNotMatch(dash, /money-strip|strip-note|od-dot/);
		assert.doesNotMatch(dash, /\.stat \{|\.stat-value|\.stat-label|\.stat-collected/);
	});
	it('the pending-only Outstanding print is gone', () => {
		assert.doesNotMatch(dash, /formatMoney\(money\.pendingCents\)\}/);
	});
	it('the surviving Outstanding is the mirror’s overdue-inclusive sum', () => {
		assert.match(dash, /formatMoney\(money\.pendingCents \+ money\.overdueCents\)/);
	});
	it('the server still computes the full money object (the mirror consumes it)', () => {
		assert.match(server, /money = \{ pendingCents, overdueCents, paidCents, overdueCount, recoveredCents \}/);
	});
	it('the actions row survives intact in the welcome header', () => {
		assert.match(dash, />Manage billing</);
		assert.match(dash, />Export taxes</);
		assert.match(dash, /class="status-badge \{isActive \? 'active' : 'inactive'\}"/);
	});
});
