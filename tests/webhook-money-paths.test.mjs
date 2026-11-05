// tests/webhook-money-paths.test.mjs
//
// Pass 2A remediation — handler-layer proofs for the webhook money
// paths (W1, W2, W4). The REAL Connect webhook handler runs,
// unmodified, with its two outside-world seams doubled (Stripe and
// the Supabase admin client — see tests/helpers/money-path-hooks.mjs),
// following the suite's existing fake-connect / fake-email pattern.
//
// What this layer proves (per the revised fix packet, Rev. 6):
//   - the classifiers return 'apply' for the exact fee-race shape
//     and the event reaches apply_invoice_payment — with NO direct
//     invoice update from the handler (the waiver lives in the RPC);
//   - the refund and dispute cases pass the charge's
//     payment-intent ID through to the RPCs;
//   - an ignored event with captured money writes the namespaced
//     send-once claim `ignored-money:<event id>`, an activity
//     record, and one owner alert — and a redelivery repeats none
//     of them, and the raw event ID is never claimed.
//
// What this layer does NOT prove: invoice state outcomes — those
// are decided inside the SQL functions and are proven by
// tests/webhook-rpc-sql.test.mjs against a throwaway database.

import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'whsec_test_fake';

register(new URL('./helpers/money-path-hooks.mjs', import.meta.url));

const { resetFakeAdmin } = await import('./helpers/fake-admin-client.mjs');
const { classifyCheckoutEvent, classifyPaymentIntentEvent } = await import(
	'../src/lib/connectWebhook.js'
);

let POST;
before(async () => {
	({ POST } = await import('../src/routes/api/webhooks/stripe-connect/+server.js'));
});

const PROJECT = {
	id: 'proj_1',
	agency_id: 'agency_1',
	project_name: 'Test Project',
	client_email: 'client@example.com'
};

function seedInvoice(overrides = {}) {
	const s = globalThis.__fakeAdmin;
	const invoice = {
		id: 'inv_1',
		project_id: 'proj_1',
		status: 'overdue',
		amount_cents: 52500,
		late_fee_cents: 2500,
		stripe_connected_account_id: null,
		stripe_payment_intent_id: null,
		milestone_id: null,
		paid_by_email: 'client@example.com',
		...overrides
	};
	s.tables.invoices.set(invoice.id, invoice);
	return invoice;
}

function postEvent(event) {
	return POST({
		request: new Request('http://test.local/api/webhooks/stripe-connect', {
			method: 'POST',
			headers: { 'stripe-signature': 't=1,v1=fake' },
			body: JSON.stringify(event)
		})
	});
}

beforeEach(() => {
	resetFakeAdmin();
	globalThis.__sentEmails = [];
	globalThis.__fakeStripe = { pis: {}, charges: {} };
	const s = globalThis.__fakeAdmin;
	s.tables.projects.set(PROJECT.id, { ...PROJECT });
	s.tables.users.set('agency_1', { id: 'agency_1', email: 'owner@example.com' });
});

describe('W1 — fee-race classification (classifier layer)', () => {
	const invoice = {
		amount_cents: 52500,
		late_fee_cents: 2500,
		status: 'overdue',
		milestone_id: null,
		stripe_connected_account_id: null
	};
	it('checkout: the exact fee-race shape applies instead of ignoring', () => {
		const d = classifyCheckoutEvent({
			session: {
				metadata: { invoice_id: 'inv_1', project_id: 'proj_1' },
				payment_status: 'paid',
				amount_total: 50000
			},
			eventAccount: null,
			invoice
		});
		assert.equal(d.action, 'apply');
	});
	it('payment intent: the exact fee-race shape applies instead of ignoring', () => {
		const d = classifyPaymentIntentEvent({
			paymentIntent: {
				metadata: { invoice_id: 'inv_1', project_id: 'proj_1' },
				amount_received: 50000,
				status: 'succeeded'
			},
			eventAccount: null,
			invoice
		});
		assert.equal(d.action, 'apply');
	});
	it('a genuine underpayment still ignores', () => {
		const d = classifyCheckoutEvent({
			session: {
				metadata: { invoice_id: 'inv_1', project_id: 'proj_1' },
				payment_status: 'paid',
				amount_total: 40000
			},
			eventAccount: null,
			invoice
		});
		assert.deepEqual(d, { action: 'ignore', reason: 'amount mismatch' });
	});
});

describe('W1 — fee-race payment reaches the RPC; the handler does not waive', () => {
	it('checkout.session.completed at the pre-fee amount calls apply_invoice_payment with no direct invoice update', async () => {
		seedInvoice();
		globalThis.__fakeStripe.pis['pi_1'] = {
			id: 'pi_1',
			application_fee_amount: 0,
			latest_charge: { id: 'ch_1', receipt_url: null }
		};
		const res = await postEvent({
			id: 'evt_fee_race',
			type: 'checkout.session.completed',
			account: null,
			data: {
				object: {
					id: 'cs_1',
					metadata: { invoice_id: 'inv_1', project_id: 'proj_1' },
					payment_status: 'paid',
					amount_total: 50000,
					payment_intent: 'pi_1',
					customer_details: { email: 'client@example.com' }
				}
			}
		});
		assert.equal(res.status, 200);
		const s = globalThis.__fakeAdmin;
		const pay = s.rpcCalls.filter((c) => c.name === 'apply_invoice_payment');
		assert.equal(pay.length, 1, 'the payment RPC is called exactly once');
		assert.equal(pay[0].args.p_amount_cents, 50000);
		assert.equal(
			s.directUpdates.filter((u) => u.table === 'invoices').length,
			0,
			'the handler must not rewrite the invoice itself — the waiver is the RPC\u2019s job'
		);
	});
});

describe('W2 — the charge\u2019s payment-intent ID is passed to the RPCs', () => {
	it('charge.refunded passes p_payment_intent_id of the refunded charge', async () => {
		seedInvoice({ status: 'paid', stripe_payment_intent_id: 'pi_A', late_fee_cents: 0, amount_cents: 50000 });
		globalThis.__fakeStripe.pis['pi_B'] = {
			id: 'pi_B',
			metadata: { invoice_id: 'inv_1', project_id: 'proj_1' }
		};
		const res = await postEvent({
			id: 'evt_refund_dup',
			type: 'charge.refunded',
			account: null,
			data: {
				object: {
					id: 'ch_B',
					payment_intent: 'pi_B',
					amount: 50000,
					amount_refunded: 50000
				}
			}
		});
		assert.equal(res.status, 200);
		const calls = globalThis.__fakeAdmin.rpcCalls.filter((c) => c.name === 'apply_invoice_refund');
		assert.equal(calls.length, 1);
		assert.equal(calls[0].args.p_payment_intent_id, 'pi_B');
	});

	it('charge.dispute.closed (lost) passes p_payment_intent_id of the disputed charge', async () => {
		seedInvoice({ status: 'paid', stripe_payment_intent_id: 'pi_A', late_fee_cents: 0, amount_cents: 50000 });
		globalThis.__fakeStripe.charges['ch_B'] = {
			id: 'ch_B',
			payment_intent: 'pi_B',
			billing_details: { email: 'client@example.com' }
		};
		globalThis.__fakeStripe.pis['pi_B'] = {
			id: 'pi_B',
			metadata: { invoice_id: 'inv_1', project_id: 'proj_1' }
		};
		const res = await postEvent({
			id: 'evt_dispute_dup',
			type: 'charge.dispute.closed',
			account: null,
			data: { object: { id: 'dp_1', charge: 'ch_B', status: 'lost', reason: 'general' } }
		});
		assert.equal(res.status, 200);
		const calls = globalThis.__fakeAdmin.rpcCalls.filter((c) => c.name === 'apply_invoice_dispute');
		assert.equal(calls.length, 1);
		assert.equal(calls[0].args.p_payment_intent_id, 'pi_B');
	});
});

describe('W4 — ignored captured money records and alerts once', () => {
	const mismatchEvent = {
		id: 'evt_mismatch',
		type: 'checkout.session.completed',
		account: null,
		data: {
			object: {
				id: 'cs_2',
				metadata: { invoice_id: 'inv_1', project_id: 'proj_1' },
				payment_status: 'paid',
				amount_total: 40000,
				payment_intent: 'pi_9',
				customer_details: { email: 'client@example.com' }
			}
		}
	};
	it('first delivery: namespaced claim + activity + owner alert; raw event ID never claimed', async () => {
		seedInvoice();
		const res = await postEvent(mismatchEvent);
		assert.equal(res.status, 200);
		const s = globalThis.__fakeAdmin;
		assert.ok(s.tables.processed_stripe_events.has('ignored-money:evt_mismatch'));
		assert.ok(!s.tables.processed_stripe_events.has('evt_mismatch'), 'raw event ID must stay unclaimed');
		assert.equal(
			s.tables.project_activities.filter((a) => a.action_type === 'ignored_payment').length,
			1
		);
		assert.ok(globalThis.__sentEmails.length >= 1, 'the owner is alerted');
	});
	it('redelivery: no second claim, activity, or alert', async () => {
		seedInvoice();
		await postEvent(mismatchEvent);
		const emailsAfterFirst = globalThis.__sentEmails.length;
		const res = await postEvent(mismatchEvent);
		assert.equal(res.status, 200);
		const s = globalThis.__fakeAdmin;
		assert.equal(
			s.tables.project_activities.filter((a) => a.action_type === 'ignored_payment').length,
			1
		);
		assert.equal(globalThis.__sentEmails.length, emailsAfterFirst);
	});
});
