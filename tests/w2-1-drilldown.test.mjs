// tests/w2-1-drilldown.test.mjs
//
// W2-1: the per-studio money drill-down. The observatory row is the
// door; the drill-down shows the studio's subscription (plan, status,
// collected), its invoices with fee/net split where paid, and B4
// stream 2 — the studio's CLIENT-invoice payment problems, which live
// only here, never in the observatory dunning queue (W2-2, stream 1).
//
// Parity is structural: src/lib/studioMoney.js is the ONE derivation
// behind both surfaces. These pins hold the math (including the
// acceptance shape: $403.00 paid at the standard rate takes $12.09)
// and the wiring.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { summarizeStudioInvoices, invoiceFeeCents, effectiveTakeRateBps, PENDING_INVOICE_STATUSES } from '../src/lib/studioMoney.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('summarizeStudioInvoices — the shared derivation', () => {
	it('the acceptance shape: $403.00 paid at the standard rate takes $12.09', () => {
		const s = summarizeStudioInvoices([
			{ amount_cents: 40000, status: 'paid' },
			{ amount_cents: 300, status: 'paid' },
			{ amount_cents: 105, status: 'sent' },
			{ amount_cents: 100, status: 'overdue' },
			{ amount_cents: 9999, status: 'draft' },
			{ amount_cents: 8888, status: 'void' }
		]);
		assert.equal(s.paidCents, 40300);
		assert.equal(s.takeCents, 1209);
		assert.equal(s.pendingCents, 205);
		assert.equal(s.pendingCount, 2);
		assert.equal(s.paidCount, 2);
	});
	it("an invoice's own recorded rate wins over the fallback", () => {
		assert.equal(invoiceFeeCents({ amount_cents: 10000, take_rate_bps: 200 }), 200);
		assert.equal(invoiceFeeCents({ amount_cents: 10000, take_rate_bps: null }), 300);
		assert.equal(invoiceFeeCents({ amount_cents: 10000 }), 300);
		const s = summarizeStudioInvoices([{ amount_cents: 10000, status: 'paid', take_rate_bps: 200 }]);
		assert.equal(s.takeCents, 200);
	});
	it('pending is exactly sent + overdue', () => {
		assert.deepEqual([...PENDING_INVOICE_STATUSES].sort(), ['overdue', 'sent']);
	});
	it('empty and nullish inputs read as zeros, never NaN', () => {
		assert.deepEqual(summarizeStudioInvoices([]), { pendingCount: 0, pendingCents: 0, paidCount: 0, paidCents: 0, takeCents: 0 });
		assert.deepEqual(summarizeStudioInvoices(null), { pendingCount: 0, pendingCents: 0, paidCount: 0, paidCents: 0, takeCents: 0 });
	});
	it('effective rate realizes from the money; no paid volume, no rate', () => {
		assert.equal(effectiveTakeRateBps({ paidCents: 40300, takeCents: 1209 }), 300);
		assert.equal(effectiveTakeRateBps({ paidCents: 0, takeCents: 0 }), null);
	});
});

describe('parity wiring', () => {
	it('/admin rows and the drill-down both derive from studioMoney', () => {
		const admin = read('../src/routes/admin/+page.server.js');
		assert.match(admin, /from '\$lib\/studioMoney\.js'/);
		assert.match(admin, /summarizeStudioInvoices\(studioInvoices\)/);
		assert.ok(!admin.includes('inv.take_rate_bps ?? TAKE_RATE_BPS.standard'));
		const drill = read('../src/routes/admin/studios/[id]/+page.server.js');
		assert.match(drill, /summarizeStudioInvoices\(invoiceRows\)/);
		assert.match(drill, /effectiveTakeRateBps\(summary\)/);
		assert.match(drill, /takeRateBpsForAgency\(studio\)/);
		assert.match(drill, /collectedByUserId\(\[studio\]\)/);
	});
	it('the drill-down is admin-only and 404s a non-studio id', () => {
		const drill = read('../src/routes/admin/studios/[id]/+page.server.js');
		assert.match(drill, /requireRoles\(role, \[ROLE_ADMIN\]/);
		assert.match(drill, /studio\.role !== 'agency'\) throw error\(404, 'Studio not found\.'\)/);
	});
	it('the observatory row is the door', () => {
		const page = read('../src/routes/admin/+page.svelte');
		assert.match(page, /href="\/admin\/studios\/\{r\.id\}"/);
	});
});

describe('B4 stream separation', () => {
	it('client payment problems render on the drill-down only', () => {
		const drillPage = read('../src/routes/admin/studios/[id]/+page.svelte');
		assert.match(drillPage, /Client payment problems/);
		assert.match(drillPage, /No client payment problems\./);
		const drill = read('../src/routes/admin/studios/[id]/+page.server.js');
		assert.match(drill, /matchFailedLiveInvoices\(/);
		assert.match(drill, /invoice_payment_failed/);
		const adminPage = read('../src/routes/admin/+page.svelte');
		assert.ok(!adminPage.includes('Client payment problems'));
	});
	it('fee/net split shows only where paid', () => {
		const drill = read('../src/routes/admin/studios/[id]/+page.server.js');
		assert.match(drill, /const fee = paid \? invoiceFeeCents\(inv\) : null;/);
		assert.match(drill, /netCents: paid \?/);
	});
});
