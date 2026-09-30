// tests/taxExport.test.mjs
//
// Tax-time income export tests. Pure logic — no database, no network,
// no SvelteKit. Run with: npm test  (node --test tests/)
//
// Covers: range parsing (year, custom, invalid), the cents→dollars math,
// per-currency totals, and CSV quoting including the formula-injection
// guard. The API route's auth + invoice query are exercised against the
// real database by the deploy verification.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	parseExportRange,
	toTaxRows,
	appendTotals,
	toCsv,
	exportFilename,
	TAX_CSV_HEADERS
} from '../src/lib/taxExport.js';

function params(obj) {
	return new URLSearchParams(obj);
}

describe('parseExportRange', () => {
	it('parses a year into UTC bounds', () => {
		const r = parseExportRange(params({ year: '2026' }));
		assert.equal(r.from.toISOString(), '2026-01-01T00:00:00.000Z');
		assert.equal(r.to.toISOString(), '2027-01-01T00:00:00.000Z');
		assert.equal(r.label, '2026');
	});

	it('parses an inclusive custom range', () => {
		const r = parseExportRange(params({ from: '2026-03-01', to: '2026-03-31' }));
		assert.equal(r.from.toISOString(), '2026-03-01T00:00:00.000Z');
		// inclusive end → exclusive bound is the next day
		assert.equal(r.to.toISOString(), '2026-04-01T00:00:00.000Z');
	});

	it('rejects bad years, bad dates, and reversed ranges', () => {
		assert.throws(() => parseExportRange(params({ year: '26' })), /YYYY/);
		assert.throws(() => parseExportRange(params({ year: '1999' })), /range/);
		assert.throws(() => parseExportRange(params({ from: '2026-01-01' })), /Both/);
		assert.throws(() => parseExportRange(params({ from: '01/01/2026', to: '2026-12-31' })), /YYYY-MM-DD/);
		assert.throws(() => parseExportRange(params({ from: '2026-12-31', to: '2026-01-01' })), /before/);
	});

	it('caps custom ranges at one year', () => {
		assert.throws(
			() => parseExportRange(params({ from: '2025-01-01', to: '2026-06-01' })),
			/capped/
		);
	});

	it('defaults to the current UTC year', () => {
		const r = parseExportRange(params({}));
		const year = new Date().getUTCFullYear();
		assert.equal(r.label, String(year));
	});
});

describe('toTaxRows', () => {
	it('shapes invoices with the cents→dollars math intact', () => {
		const rows = toTaxRows([
			{
				id: 'inv-1',
				amount_cents: 50000,
				currency: 'usd',
				paid_at: '2026-04-15T10:30:00Z',
				projects: { project_name: 'Acme rebrand', client_email: 'c@acme.co' },
				project_milestones: { title: 'Phase 1' }
			}
		]);
		assert.equal(rows.length, 1);
		assert.equal(rows[0].paidDate, '2026-04-15');
		assert.equal(rows[0].amountCents, 50000);
		assert.equal(rows[0].project, 'Acme rebrand');
		assert.equal(rows[0].milestone, 'Phase 1');
		assert.equal(rows[0].currency, 'USD');
	});

	it('tolerates missing joins', () => {
		const rows = toTaxRows([{ id: 'inv-2', amount_cents: 100, currency: 'usd', paid_at: null }]);
		assert.equal(rows[0].paidDate, '');
		assert.equal(rows[0].project, '');
		assert.equal(rows[0].milestone, '');
	});
});

describe('appendTotals', () => {
	it('adds one TOTAL row per currency', () => {
		const rows = appendTotals([
			{ amountCents: 50000, currency: 'USD' },
			{ amountCents: 25000, currency: 'USD' },
			{ amountCents: 10000, currency: 'EUR' }
		]);
		const totals = rows.filter((r) => r.isTotal);
		assert.equal(totals.length, 2);
		assert.equal(totals.find((t) => t.currency === 'USD').amountCents, 75000);
		assert.equal(totals.find((t) => t.currency === 'EUR').amountCents, 10000);
	});

	it('adds no totals for an empty export', () => {
		assert.deepEqual(appendTotals([]), []);
	});
});

describe('toCsv', () => {
	it('writes the header and formats amounts to two decimals', () => {
		const csv = toCsv([
			{ paidDate: '2026-04-15', invoiceId: 'inv-1', project: 'Acme', clientEmail: 'c@a.co', milestone: '', amountCents: 50000, currency: 'USD' }
		]);
		const lines = csv.split('\r\n');
		assert.equal(lines[0], TAX_CSV_HEADERS.join(','));
		assert.ok(lines[1].includes('500.00'));
		assert.ok(lines[1].startsWith('2026-04-15,inv-1,Acme,c@a.co,,500.00,USD'));
	});

	it('quotes fields with commas, quotes, and newlines', () => {
		const csv = toCsv([
			{ paidDate: '2026-01-01', invoiceId: 'i', project: 'Acme, Inc.', clientEmail: 'c@a.co', milestone: 'Say "hi"\nbye', amountCents: 100, currency: 'USD' }
		]);
		const line = csv.split('\r\n')[1];
		assert.ok(line.includes('"Acme, Inc."'), line);
		assert.ok(line.includes('"Say ""hi""\nbye"'), line);
	});

	it('neutralizes spreadsheet formula injection', () => {
		const csv = toCsv([
			{ paidDate: '2026-01-01', invoiceId: 'i', project: '=cmd|evil', clientEmail: '@x', milestone: '', amountCents: 100, currency: 'USD' }
		]);
		const line = csv.split('\r\n')[1];
		assert.ok(line.includes("'=cmd|evil"), line);
		assert.ok(line.includes("'@x"), line);
	});
});

describe('exportFilename', () => {
	it('builds a safe filename', () => {
		assert.equal(exportFilename('2026'), 'mise-income-2026.csv');
		assert.equal(exportFilename('2026-01-01_to_2026-12-31'), 'mise-income-2026-01-01_to_2026-12-31.csv');
		assert.equal(exportFilename('../../etc'), 'mise-income-etc.csv');
	});
});
