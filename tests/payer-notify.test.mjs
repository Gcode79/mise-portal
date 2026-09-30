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

import { moneyEmailRecipients } from '../src/lib/moneyRecipients.js';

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
