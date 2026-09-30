// tests/payer-notify.test.mjs
//
// Money-email recipient tests. Pure logic — no database, no network, no
// SvelteKit. Run with: npm test  (node --test tests/)
//
// Covers the cycle-3 payer-notification fix: magic-invite members can pay
// invoices, so money emails must reach the ACTUAL payer (invoice.paid_by_email)
// in addition to project.client_email — one send per address, deduped.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { moneyEmailRecipients, eventPayerEmail, payerEmailFromStripeObject } from '../src/lib/moneyRecipients.js';

const projectWithClient = { client_email: 'client@example.com' };

describe('moneyEmailRecipients', () => {
	it('returns just client_email when no payer is known (existing behavior)', () => {
		assert.deepEqual(moneyEmailRecipients(projectWithClient, null), ['client@example.com']);
		assert.deepEqual(moneyEmailRecipients(projectWithClient, undefined), ['client@example.com']);
	});

	it('notifies both client and payer when they differ', () => {
		assert.deepEqual(moneyEmailRecipients(projectWithClient, 'member@example.com'), [
			'client@example.com',
			'member@example.com'
		]);
	});

	it('sends only once when the payer IS the client email', () => {
		assert.deepEqual(moneyEmailRecipients(projectWithClient, 'client@example.com'), [
			'client@example.com'
		]);
	});

	it('dedupes case-insensitively', () => {
		assert.deepEqual(moneyEmailRecipients(projectWithClient, 'Client@Example.COM'), [
			'client@example.com'
		]);
	});

	it('trims whitespace and ignores blank payer emails', () => {
		assert.deepEqual(moneyEmailRecipients(projectWithClient, '  member@example.com  '), [
			'client@example.com',
			'member@example.com'
		]);
		assert.deepEqual(moneyEmailRecipients(projectWithClient, '   '), ['client@example.com']);
	});

	it('falls back to the payer alone when client_email is missing', () => {
		assert.deepEqual(moneyEmailRecipients({ client_email: null }, 'member@example.com'), [
			'member@example.com'
		]);
		assert.deepEqual(moneyEmailRecipients({}, 'member@example.com'), ['member@example.com']);
	});

	it('returns no recipients when neither address exists', () => {
		assert.deepEqual(moneyEmailRecipients({ client_email: '' }, null), []);
		assert.deepEqual(moneyEmailRecipients(null, undefined), []);
	});
});

describe('eventPayerEmail', () => {
	it('prefers customer_details.email on a checkout session (what the payer typed)', () => {
		const event = {
			data: {
				object: {
					customer_details: { email: 'actual-payer@example.com' },
					customer_email: 'stale-column@example.com'
				}
			}
		};
		assert.equal(eventPayerEmail(event), 'actual-payer@example.com');
	});

	it('falls back to customer_email when customer_details is absent', () => {
		const event = { data: { object: { customer_email: 'creator@example.com' } } };
		assert.equal(eventPayerEmail(event), 'creator@example.com');
	});

	it('reads receipt_email on payment intents', () => {
		const event = { data: { object: { id: 'pi_123', receipt_email: 'pi-payer@example.com' } } };
		assert.equal(eventPayerEmail(event), 'pi-payer@example.com');
	});

	it('reads receipt_email then billing_details.email on charges', () => {
		assert.equal(
			eventPayerEmail({ data: { object: { receipt_email: 'r@example.com', billing_details: { email: 'b@example.com' } } } }),
			'r@example.com'
		);
		assert.equal(
			eventPayerEmail({ data: { object: { billing_details: { email: 'b@example.com' } } } }),
			'b@example.com'
		);
	});

	it('returns null for dispute events (no payer email on the object) so callers fall back to the column', () => {
		const event = { data: { object: { id: 'dp_123', charge: 'ch_123', status: 'needs_response' } } };
		assert.equal(eventPayerEmail(event), null);
	});

	it('returns null on malformed input and trims whitespace', () => {
		assert.equal(eventPayerEmail(null), null);
		assert.equal(eventPayerEmail({}), null);
		assert.equal(eventPayerEmail({ data: {} }), null);
		assert.equal(eventPayerEmail({ data: { object: { customer_email: '  spaced@example.com  ' } } }), 'spaced@example.com');
		assert.equal(eventPayerEmail({ data: { object: { customer_email: '   ' } } }), null);
		assert.equal(eventPayerEmail({ data: { object: { customer_email: 42 } } }), null);
	});
});

describe('payerEmailFromStripeObject', () => {
	it('resolves a raw charge object without an event wrapper (dispute handler)', () => {
		assert.equal(
			payerEmailFromStripeObject({ receipt_email: 'charge-payer@example.com' }),
			'charge-payer@example.com'
		);
		assert.equal(payerEmailFromStripeObject(null), null);
		assert.equal(payerEmailFromStripeObject({}), null);
	});
});
