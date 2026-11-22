// webhook-classifier-contract.test.mjs — the fabricated payment
// event and fixture invoice, traced against EVERY prerequisite
// of the candidate's Connect webhook classifier
// (src/lib/connectWebhook.js, classifyCheckoutEvent) and the
// apply path behind it. Attempt 6's event was ignored twice
// over: the session carried no payment_status ('session not
// paid'), and the fixture invoice carried no
// stripe_connected_account_id ('account mismatch' would have
// been next). Both were harness-side omissions; the candidate's
// guards are unchanged and these tests prove they still refuse
// everything they refused before.
//
// Classifier prerequisites, traced (route:
// src/routes/api/webhooks/stripe-connect/+server.js):
//   signature — verified by the route before classification
//     (attempt 6's event passed it: it WAS classified);
//   metadata invoice_id + project_id — present in the event;
//   invoice found via getProjectInvoice (select *) — the
//     fixture invoice exists on the project;
//   payment_status 'paid' — the attempt-6 omission, corrected
//     in the event payload;
//   milestone — the check fires only when the session claims a
//     milestone id; neither the session nor the fixture invoice
//     carries one (skipped by design);
//   account — event.account must equal the invoice's
//     stripe_connected_account_id; corrected in the fixture;
//   amount — session.amount_total must equal invoice
//     amount_cents (5000 on both sides);
//   currency — read NOWHERE in the classifier, the route, or
//     the apply RPC's checks: not a prerequisite, and the
//     fabricated session is not decorated with unread fields;
//   status — the invoice must be payable ('sent' ✓) and not
//     already paid.
// Run: node --test verification/webhook-classifier-contract.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyCheckoutEvent, classifyAsyncPaymentEvent } from '../src/lib/connectWebhook.js';

const ACCOUNT = 'acct_verify_local';
const session = { id: 'cs_verify_local', amount_total: 5000, payment_status: 'paid', payment_intent: 'pi_verify_local', metadata: { invoice_id: 'inv-1', project_id: 'proj-1' }, customer_details: { email: 'client@verify.test' } };
const invoice = { id: 'inv-1', project_id: 'proj-1', amount_cents: 5000, status: 'sent', stripe_connected_account_id: ACCOUNT, milestone_id: null };

test('the corrected fabricated event + fixture invoice classify as apply', () => {
	assert.deepEqual(classifyCheckoutEvent({ session, eventAccount: ACCOUNT, invoice }), { action: 'apply' });
});

test('attempt 6, gate 1: a session with no payment_status cannot release (session not paid)', () => {
	const { payment_status, ...unpaid } = session;
	assert.deepEqual(classifyCheckoutEvent({ session: unpaid, eventAccount: ACCOUNT, invoice }), { action: 'ignore', reason: 'session not paid' });
	assert.deepEqual(classifyCheckoutEvent({ session: { ...session, payment_status: 'unpaid' }, eventAccount: ACCOUNT, invoice }), { action: 'ignore', reason: 'session not paid' });
});

test('attempt 6, gate 2: an invoice with no connected account cannot be paid by a Connect event', () => {
	const { stripe_connected_account_id, ...noAccount } = invoice;
	assert.deepEqual(classifyCheckoutEvent({ session, eventAccount: ACCOUNT, invoice: noAccount }), { action: 'ignore', reason: 'account mismatch' });
});

test('a cross-account event cannot release', () => {
	assert.deepEqual(classifyCheckoutEvent({ session, eventAccount: 'acct_other', invoice }), { action: 'ignore', reason: 'account mismatch' });
});

test('an underpaid session cannot release (amount mismatch)', () => {
	assert.deepEqual(classifyCheckoutEvent({ session: { ...session, amount_total: 4999 }, eventAccount: ACCOUNT, invoice }), { action: 'ignore', reason: 'amount mismatch' });
});

test('missing metadata and unknown invoices are ignored', () => {
	assert.deepEqual(classifyCheckoutEvent({ session: { ...session, metadata: {} }, eventAccount: ACCOUNT, invoice }), { action: 'ignore', reason: 'missing invoice metadata' });
	assert.deepEqual(classifyCheckoutEvent({ session, eventAccount: ACCOUNT, invoice: null }), { action: 'ignore', reason: 'invoice not found' });
});

test('an already-paid invoice is a no-op; a non-payable one is ignored', () => {
	assert.deepEqual(classifyCheckoutEvent({ session, eventAccount: ACCOUNT, invoice: { ...invoice, status: 'paid' } }), { action: 'noop', reason: 'already paid' });
	assert.equal(classifyCheckoutEvent({ session, eventAccount: ACCOUNT, invoice: { ...invoice, status: 'draft' } }).action, 'ignore');
});

test('a claimed milestone that does not match the invoice is ignored', () => {
	const s = { ...session, metadata: { ...session.metadata, milestone_id: 'm-2' } };
	assert.deepEqual(classifyCheckoutEvent({ session: s, eventAccount: ACCOUNT, invoice: { ...invoice, milestone_id: 'm-1' } }), { action: 'ignore', reason: 'milestone mismatch' });
});

test('the async settlement path still requires success and applies like a paid completion', () => {
	assert.deepEqual(classifyAsyncPaymentEvent({ session: { ...session, payment_status: 'unpaid' }, eventAccount: ACCOUNT, invoice, succeeded: false }), { action: 'noop', reason: 'async payment failed' });
	assert.deepEqual(classifyAsyncPaymentEvent({ session: { ...session, payment_status: 'unpaid' }, eventAccount: ACCOUNT, invoice, succeeded: true }), { action: 'apply' });
});

test('source contracts: the event carries payment_status paid; the invoice carries the Connect account', () => {
	const httpVerify = readFileSync(new URL('./http-verify.mjs', import.meta.url), 'utf8');
	assert.match(httpVerify, /payment_status: 'paid'/);
	const fixtures = readFileSync(new URL('./fixtures.mjs', import.meta.url), 'utf8');
	const invoiceBlock = fixtures.slice(fixtures.indexOf("table: 'invoices'"), fixtures.indexOf("table: 'invoices'") + 800);
	assert.match(invoiceBlock, /stripe_connected_account_id: CONNECT_ACCOUNT/);
	assert.match(invoiceBlock, /amount_cents: AMOUNT_CENTS/);
	assert.match(invoiceBlock, /status: 'sent'/);
});
