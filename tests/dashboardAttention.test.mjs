// tests/dashboardAttention.test.mjs
//
// Phase 31: Studio Command Center — pure logic tests.
// Covers: per-project attention aggregation, overdue-first sorting.
//
// Run with: npm test

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	getAttentionByProject,
	sortAttentionProjects,
	UNPAID_INVOICE_STATUSES,
	UNSIGNED_CONTRACT_STATUS,
} from '../src/lib/dashboardAttention.js';

describe('getAttentionByProject', () => {
	it('flags a project with a sent invoice', () => {
		const result = getAttentionByProject(
			[{ project_id: 'p1', status: 'sent', amount_cents: 50000 }],
			[]
		);
		assert.deepEqual(result, {
			p1: { unpaidInvoices: 1, unpaidCents: 50000, unsignedContracts: 0 },
		});
	});

	it('flags a project with an overdue invoice', () => {
		const result = getAttentionByProject(
			[{ project_id: 'p1', status: 'overdue', amount_cents: 25000 }],
			[]
		);
		assert.equal(result.p1.unpaidInvoices, 1);
		assert.equal(result.p1.unpaidCents, 25000);
	});

	it('flags a project with a sent contract', () => {
		const result = getAttentionByProject([], [{ project_id: 'p2', status: 'sent' }]);
		assert.deepEqual(result, {
			p2: { unpaidInvoices: 0, unpaidCents: 0, unsignedContracts: 1 },
		});
	});

	it('ignores paid, void, and draft invoices', () => {
		const result = getAttentionByProject(
			[
				{ project_id: 'p1', status: 'paid', amount_cents: 10000 },
				{ project_id: 'p1', status: 'void', amount_cents: 20000 },
				{ project_id: 'p1', status: 'draft', amount_cents: 30000 },
			],
			[]
		);
		assert.deepEqual(result, {});
	});

	it('ignores signed, draft, and void contracts', () => {
		const result = getAttentionByProject(
			[],
			[
				{ project_id: 'p1', status: 'signed' },
				{ project_id: 'p1', status: 'draft' },
				{ project_id: 'p1', status: 'void' },
			]
		);
		assert.deepEqual(result, {});
	});

	it('aggregates multiple invoices and contracts per project', () => {
		const result = getAttentionByProject(
			[
				{ project_id: 'p1', status: 'sent', amount_cents: 10000 },
				{ project_id: 'p1', status: 'overdue', amount_cents: 20000 },
				{ project_id: 'p2', status: 'sent', amount_cents: 5000 },
			],
			[
				{ project_id: 'p1', status: 'sent' },
				{ project_id: 'p1', status: 'sent' },
			]
		);
		assert.equal(result.p1.unpaidInvoices, 2);
		assert.equal(result.p1.unpaidCents, 30000);
		assert.equal(result.p1.unsignedContracts, 2);
		assert.equal(result.p2.unpaidInvoices, 1);
		assert.equal(result.p2.unpaidCents, 5000);
	});

	it('skips rows with missing project_id', () => {
		const result = getAttentionByProject(
			[{ project_id: null, status: 'sent', amount_cents: 100 }],
			[{ project_id: undefined, status: 'sent' }]
		);
		assert.deepEqual(result, {});
	});

	it('returns empty object for empty inputs', () => {
		assert.deepEqual(getAttentionByProject([], []), {});
		assert.deepEqual(getAttentionByProject(null, undefined), {});
	});
});

describe('sortAttentionProjects', () => {
	it('puts overdue projects first', () => {
		const byProject = {
			p1: { unpaidInvoices: 1, unpaidCents: 100000, unsignedContracts: 0 },
			p2: { unpaidInvoices: 1, unpaidCents: 1000, unsignedContracts: 0 },
		};
		const invoices = [
			{ project_id: 'p1', status: 'sent' },
			{ project_id: 'p2', status: 'overdue' },
		];
		assert.deepEqual(sortAttentionProjects(byProject, invoices), ['p2', 'p1']);
	});

	it('sorts by unpaid amount descending when no overdue', () => {
		const byProject = {
			p1: { unpaidInvoices: 1, unpaidCents: 5000, unsignedContracts: 0 },
			p2: { unpaidInvoices: 1, unpaidCents: 50000, unsignedContracts: 0 },
			p3: { unpaidInvoices: 0, unpaidCents: 0, unsignedContracts: 1 },
		};
		const invoices = [
			{ project_id: 'p1', status: 'sent' },
			{ project_id: 'p2', status: 'sent' },
		];
		assert.deepEqual(sortAttentionProjects(byProject, invoices), ['p2', 'p1', 'p3']);
	});
});

describe('status constants', () => {
	it('unpaid means sent or overdue', () => {
		assert.deepEqual(UNPAID_INVOICE_STATUSES, ['sent', 'overdue']);
	});
	it('unsigned means sent', () => {
		assert.equal(UNSIGNED_CONTRACT_STATUS, 'sent');
	});
});
