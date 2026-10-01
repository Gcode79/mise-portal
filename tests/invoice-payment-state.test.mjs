// tests/invoice-payment-state.test.mjs
//
// Unit tests for classifyCheckoutSessionStatus() in src/lib/invoices.js —
// the pure mapping from a Stripe Checkout session status to the
// client-facing invoice payment state shown on the portal. No database,
// no network. Run with: npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { classifyCheckoutSessionStatus } from '../src/lib/invoices.js';

describe('classifyCheckoutSessionStatus', () => {
	it('maps an open session to pending (client started checkout, has not paid)', () => {
		assert.equal(classifyCheckoutSessionStatus('open'), 'pending');
	});

	it('maps a complete session to processing (paid at Stripe, webhook catching up)', () => {
		assert.equal(classifyCheckoutSessionStatus('complete'), 'processing');
	});

	it('maps expired sessions to null (next Pay click mints a fresh session)', () => {
		assert.equal(classifyCheckoutSessionStatus('expired'), null);
	});

	it('maps missing/unknown statuses to null (fail closed to today\'s behavior)', () => {
		assert.equal(classifyCheckoutSessionStatus(null), null);
		assert.equal(classifyCheckoutSessionStatus(undefined), null);
		assert.equal(classifyCheckoutSessionStatus('bogus'), null);
	});
});
