// tests/clientPortal.test.mjs
//
// Phase 29: Client Portal Polish — pure logic tests.
// Covers: action card priority, tab visibility.
//
// Run with: npm test

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getClientActionState, getVisibleTabs } from '../src/lib/clientPortal.js';

describe('getClientActionState', () => {
	it('priority 1: unpaid invoice beats unsigned contract', () => {
		const invoices = [{ status: 'sent', amount_cents: 50000 }];
		const contracts = [{ status: 'sent' }];
		const result = getClientActionState(invoices, contracts, []);
		assert.equal(result.type, 'invoice');
		assert.ok(result.text.includes('Pay $500.00'));
		assert.equal(result.link, '#invoices');
	});

	it('includes locked file count in invoice text', () => {
		const invoices = [{ status: 'overdue', amount_cents: 25000 }];
		const vaultFiles = [{ locked: true }, { locked: true }, { locked: false }];
		const result = getClientActionState(invoices, [], vaultFiles);
		assert.equal(result.text, 'Pay $250.00 to unlock 2 files');
	});

	it('singular "file" for one locked file', () => {
		const invoices = [{ status: 'sent', amount_cents: 10000 }];
		const vaultFiles = [{ locked: true }];
		const result = getClientActionState(invoices, [], vaultFiles);
		assert.equal(result.text, 'Pay $100.00 to unlock 1 file');
	});

	it('omits file count when no locked files', () => {
		const invoices = [{ status: 'sent', amount_cents: 10000 }];
		const result = getClientActionState(invoices, [], []);
		assert.equal(result.text, 'Pay $100.00');
	});

	it('names the milestone the invoice bills (Q1-4)', () => {
		const invoices = [{ status: 'sent', amount_cents: 50000, milestone_title: 'Brand identity package' }];
		const result = getClientActionState(invoices, [], []);
		assert.equal(result.text, 'Pay $500.00 for Brand identity package');
	});

	it('counts the other unpaid invoices (Q1-4)', () => {
		const invoices = [
			{ status: 'sent', amount_cents: 50000, milestone_title: 'Brand identity package' },
			{ status: 'overdue', amount_cents: 25000, milestone_title: 'Website build' }
		];
		const result = getClientActionState(invoices, [], []);
		assert.equal(result.text, 'Pay $500.00 for Brand identity package — 1 of 2 unpaid');
	});

	it('priority 2: unsigned contract when no unpaid invoice', () => {
		const invoices = [{ status: 'paid', amount_cents: 50000 }];
		const contracts = [{ status: 'sent' }];
		const result = getClientActionState(invoices, contracts, []);
		assert.equal(result.type, 'contract');
		assert.equal(result.text, 'Sign your agreement');
		assert.equal(result.link, '#agreements');
	});

	it('default: caught up when nothing pending', () => {
		const result = getClientActionState([], [], []);
		assert.equal(result.type, 'caught-up');
		assert.equal(result.text, "You're all caught up ✓");
		assert.equal(result.link, null);
	});

	it('ignores void/draft contracts', () => {
		const contracts = [{ status: 'draft' }, { status: 'void' }];
		const result = getClientActionState([], contracts, []);
		assert.equal(result.type, 'caught-up');
	});

	it('ignores paid invoices', () => {
		const invoices = [{ status: 'paid', amount_cents: 50000 }];
		const result = getClientActionState(invoices, [], []);
		assert.equal(result.type, 'caught-up');
	});
});

describe('getVisibleTabs', () => {
	it('studio sees all tabs in default order', () => {
		const tabs = getVisibleTabs(false, []);
		assert.deepEqual(tabs.map(t => t[0]), ['vault', 'bookings', 'invoices', 'agreements', 'messages']);
	});

	it('client sees reordered tabs without bookings when empty', () => {
		const tabs = getVisibleTabs(true, []);
		assert.deepEqual(tabs.map(t => t[0]), ['vault', 'invoices', 'agreements', 'messages']);
	});

	it('client sees bookings tab when bookings exist', () => {
		const tabs = getVisibleTabs(true, [{ id: '1' }]);
		assert.deepEqual(tabs.map(t => t[0]), ['vault', 'bookings', 'invoices', 'agreements', 'messages']);
	});

	it('client tab labels are correct', () => {
		const tabs = getVisibleTabs(true, []);
		assert.deepEqual(tabs.map(t => t[1]), ['Vault', 'Billing & Invoices', 'Agreements & Intake', 'Messages']);
	});
});
