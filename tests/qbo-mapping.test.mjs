// tests/qbo-mapping.test.mjs
// Pure mapping checks for the QuickBooks sync. This is the money path:
// cents->dollars, DocNumber idempotency, and customer matching.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
	miseDocNumber,
	centsToMoney,
	toQboDate,
	customerQueryByEmail,
	buildCustomerPayload,
	buildInvoicePayload,
	buildVoidPayload,
	QBO_SCOPES
} from '../src/lib/qboMapping.js';
import { buildIntuitAuthUrl, qboBase, QBO_MINOR_VERSION } from '../src/lib/quickbooks.js';

const INVOICE = {
	id: '0192f3c4-5d6e-7a8b-9c0d-1e2f3a4b5c6d',
	amount_cents: 125000,
	sent_at: '2026-10-01T12:00:00.000Z',
	due_at: '2026-10-31T12:00:00.000Z'
};
const PROJECT = { project_name: 'Brand Film — Acme', client_email: 'client@acme.test' };

test('cents convert to fixed 2-decimal money, never a float', () => {
	assert.equal(centsToMoney(125000), '1250.00');
	assert.equal(centsToMoney(1), '0.01');
	assert.equal(centsToMoney(99), '0.99');
	assert.equal(centsToMoney(100), '1.00');
	assert.equal(centsToMoney(0), '0.00');
	assert.equal(centsToMoney(-2500), '-25.00');
	assert.equal(centsToMoney(10.6), '0.11', 'rounds to the nearest cent');
	assert.equal(centsToMoney(NaN), '0.00');
	// Always two decimals: QBO rejects bare numbers.
	assert.match(centsToMoney(1234), /^\d+\.\d{2}$/);
});

test('DocNumber is deterministic and within the QBO 21-char limit', () => {
	const a = miseDocNumber(INVOICE.id);
	const b = miseDocNumber(INVOICE.id);
	assert.equal(a, b, 'same invoice must always produce the same DocNumber');
	assert.ok(a.length <= 21, `DocNumber must fit QBO limit, got ${a.length}`);
	assert.match(a, /^MISE-[0-9A-F]{1,16}$/);
	// Different invoices must not collide.
	assert.notEqual(miseDocNumber(INVOICE.id), miseDocNumber('0192f3c4-0000-7a8b-9c0d-1e2f3a4b5c6d'));
});

test('dates map to QBO YYYY-MM-DD, invalid input degrades to empty', () => {
	assert.equal(toQboDate('2026-10-01T12:00:00.000Z'), '2026-10-01');
	assert.equal(toQboDate(null), '');
	assert.equal(toQboDate('not a date'), '');
});

test('customer email query is fully qualified and quote-escaped', () => {
	assert.equal(customerQueryByEmail('client@acme.test'), "PrimaryEmailAddr = 'client@acme.test'");
	// A quote in the email must not break out of the where-clause.
	assert.ok(!customerQueryByEmail('a"b@c.test').includes('"b'));
	assert.equal(customerQueryByEmail(''), '');
});

test('customer DisplayName is unique per company by folding in the email', () => {
	const payload = buildCustomerPayload({ email: 'client@acme.test', name: 'Acme Inc' });
	assert.equal(payload.DisplayName, 'Acme Inc <client@acme.test>');
	assert.equal(payload.PrimaryEmailAddr.Address, 'client@acme.test');
	// Falls back to the mailbox local-part when there is no name.
	assert.equal(buildCustomerPayload({ email: 'jo@acme.test' }).DisplayName, 'jo <jo@acme.test>');
});

test('invoice payload carries the right money, customer and docnumber', () => {
	const payload = buildInvoicePayload({
		invoice: INVOICE,
		project: PROJECT,
		qboCustomerId: '42'
	});

	assert.equal(payload.DocNumber, miseDocNumber(INVOICE.id));
	assert.deepEqual(payload.CustomerRef, { value: '42' });
	assert.equal(payload.TxnDate, '2026-10-01');
	assert.equal(payload.DueDate, '2026-10-31');
	assert.equal(payload.Line.length, 1, 'one project-level line, not per-file');
	assert.equal(payload.Line[0].Amount, '1250.00');
	assert.equal(payload.Line[0].SalesItemLineDetail.UnitPrice, '1250.00');
	assert.equal(payload.Line[0].DetailType, 'SalesItemLineDetail');
	assert.ok(payload.Line[0].Description.includes('Brand Film — Acme'));
});

test('invoice payload sets no tax and does not double-send email', () => {
	const payload = buildInvoicePayload({ invoice: INVOICE, project: PROJECT, qboCustomerId: '1' });
	// Mise has no tax engine — pushing a rate would invent a liability.
	assert.equal(payload.TaxDetail, undefined);
	assert.equal(payload.TxnTaxDetail, undefined);
	// Mise already sends its own branded email.
	assert.equal(payload.EmailStatus, 'NotSet');
	assert.equal(payload.BillEmail.Address, PROJECT.client_email);
});

test('invoice payload omits DueDate when the invoice is due on receipt', () => {
	const payload = buildInvoicePayload({
		invoice: { ...INVOICE, due_at: null },
		project: PROJECT,
		qboCustomerId: '1'
	});
	assert.equal(payload.DueDate, '');
});

test('void payload uses the QBO void verb', () => {
	assert.deepEqual(buildVoidPayload(), { void: 'void' });
});

test('intuit consent requests accounting scope only', () => {
	assert.deepEqual(QBO_SCOPES, ['com.intuit.quickbooks.accounting']);
	const url = new URL(buildIntuitAuthUrl('cid', 'https://miseportal.com/api/quickbooks/callback', 'nonce'));
	assert.equal(url.origin + url.pathname, 'https://appcenter.intuit.com/connect/oauth2');
	assert.equal(url.searchParams.get('client_id'), 'cid');
	assert.equal(url.searchParams.get('response_type'), 'code');
	assert.equal(url.searchParams.get('scope'), 'com.intuit.quickbooks.accounting');
	assert.equal(url.searchParams.get('state'), 'nonce');
});

test('environment selects the right host and never silently uses production', () => {
	assert.equal(qboBase('sandbox'), 'https://sandbox-quickbooks.api.intuit.com');
	assert.equal(qboBase('production'), 'https://quickbooks.api.intuit.com');
	// Unknown env must fail safe to sandbox, never to the real books.
	assert.equal(qboBase('prod'), 'https://sandbox-quickbooks.api.intuit.com');
	assert.equal(qboBase(undefined), 'https://sandbox-quickbooks.api.intuit.com');
});

test('minor version is pinned', () => {
	assert.equal(typeof QBO_MINOR_VERSION, 'number');
	assert.ok(QBO_MINOR_VERSION >= 75);
});