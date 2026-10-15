// Design audit #3 — settings items: AC-1 (client Payment history to the
// page's table standard + no amount-less rows), AC-3 (usage meter
// gradient stays in the sky family), AC-4b (one success green: --ok).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const client = readFileSync(new URL('../src/routes/settings/client/+page.svelte', import.meta.url), 'utf8');
const payments = readFileSync(new URL('../src/lib/clientPayments.js', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/routes/settings/+page.svelte', import.meta.url), 'utf8');
const domain = readFileSync(new URL('../src/lib/components/CustomDomainPanel.svelte', import.meta.url), 'utf8');

describe('audit #3 · settings surfaces', () => {
	it('AC-1: payment history renders as a table with Project / Amount / Date paid columns', () => {
		assert.match(client, /<table class="history-table">/);
		assert.match(client, /<th scope="col">Project<\/th><th scope="col" class="num">Amount<\/th><th scope="col" class="num">Date paid<\/th>/);
		assert.ok(!client.includes('history-list') && !client.includes('history-item'));
		assert.match(client, /\.history-table \{[^}]*border-collapse: collapse;/);
	});

	it('AC-1: a history row can never render without a numeric amount', () => {
		assert.match(payments, /amount: Number\(row\.amount_cents\)/);
		assert.match(payments, /\.filter\(\(row\) => Number\.isFinite\(row\.amount\)\)/);
	});

	it('AC-3: the usage meter gradient stays in the sky family (no indigo terminus)', () => {
		const fill = settings.match(/\.meter-fill \{[^}]*\}/)?.[0] ?? '';
		assert.match(fill, /linear-gradient\(90deg, #7DD3FC, #0EA5E9\)/);
		assert.ok(!/6366F1/i.test(fill));
	});

	it('AC-3 (QC extension): the avatar fallback gradient also stays in the sky family', () => {
		const avatar = settings.match(/\.avatar-fallback \{[^}]*\}/)?.[0] ?? '';
		assert.match(avatar, /linear-gradient\(135deg, #0ea5e9, #0284c7\)/);
		assert.ok(!/6366f1/i.test(avatar));
	});

	it('AC-4b: the domain badge uses the single success token', () => {
		assert.match(domain, /\.badge-ok \{ background: rgba\(74, 222, 128, 0\.15\); color: var\(--ok\); \}/);
		assert.ok(!domain.includes('#34d399') && !domain.includes('52, 211, 153'));
	});
});
