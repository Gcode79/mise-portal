// tests/w2-2-dunning.test.mjs
//
// W2-2 (B4 stream 1): the observatory dunning queue — studios failing
// to pay MISE. The DATA CHECK that shaped the build: the webhook
// handler acted on these events from the start (past_due flips,
// recovery flips, the Partners clawback) but stored NONE of the
// detail — processed_stripe_events holds only event id + type for
// idempotency. So migration 061 adds platform_dunning_events, the
// webhook writes it as it processes, and history starts at that
// deploy. Nothing is backfilled, and these pins hold that line.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { summarizeDunning, buildDunningQueue, summarizeDisputes } from '../src/lib/dunning.js';
import { dunningRowFromInvoiceEvent, dunningRowFromDisputeEvent } from '../src/lib/dunningLedger.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const fail = (over = {}) => ({
	event_type: 'invoice.payment_failed',
	agency_id: 'agency-1',
	invoice_id: 'in_1',
	amount_cents: 4900,
	attempt_count: 1,
	decline_code: 'card_declined',
	event_created_at: '2026-10-30T10:00:00Z',
	...over
});
const paid = (over = {}) => ({
	event_type: 'invoice.payment_succeeded',
	agency_id: 'agency-1',
	invoice_id: 'in_1',
	amount_cents: 4900,
	attempt_count: 1,
	event_created_at: '2026-10-30T11:00:00Z',
	...over
});

describe('summarizeDunning — the operator set', () => {
	it('true zeros on an empty ledger; rates null, never invented', () => {
		const s = summarizeDunning([]);
		assert.equal(s.failedVolumeCents, 0);
		assert.equal(s.failedInvoiceCount, 0);
		assert.equal(s.recoveredVolumeCents, 0);
		assert.equal(s.failureRate, null);
		assert.equal(s.recoveryRate, null);
		assert.equal(s.firstRecordedAt, null);
	});
	it('failed volume sums attempts; failed invoices count distinct', () => {
		const s = summarizeDunning([fail(), fail({ attempt_count: 2, event_created_at: '2026-10-31T10:00:00Z' })]);
		assert.equal(s.failedVolumeCents, 9800);
		assert.equal(s.failedEventCount, 2);
		assert.equal(s.failedInvoiceCount, 1);
	});
	it('recovery: paid after retry (attempt_count > 1) or after a recorded failure', () => {
		const s = summarizeDunning([fail(), paid({ attempt_count: 2 })]);
		assert.equal(s.recoveredCount, 1);
		assert.equal(s.recoveredVolumeCents, 4900);
		assert.equal(s.recoveryRate, 1);
		const firstTry = summarizeDunning([paid({ invoice_id: 'in_9' })]);
		assert.equal(firstTry.recoveredCount, 0);
		assert.equal(firstTry.failureRate, 0);
	});
	it('decline breakdown groups by code with a not-recorded bucket', () => {
		const s = summarizeDunning([
			fail(),
			fail({ invoice_id: 'in_2', decline_code: null, amount_cents: 2900 }),
			fail({ invoice_id: 'in_3', decline_code: 'card_declined', amount_cents: 100 })
		]);
		assert.deepEqual(s.declineBreakdown[0], { code: 'card_declined', count: 2, volumeCents: 5000 });
		assert.deepEqual(s.declineBreakdown[1], { code: 'not_recorded', count: 1, volumeCents: 2900 });
	});
});

describe('queue + disputes', () => {
	it('the queue enriches past-due studios with their LATEST failure only', () => {
		const q = buildDunningQueue(
			[{ id: 'agency-1', name: 'Studio One', email: 'a@x.com', plan: 'Studio', pastDueSince: '2026-10-29T00:00:00Z' }],
			[fail(), fail({ attempt_count: 3, amount_cents: 4900, next_attempt_at: '2026-11-02T00:00:00Z', event_created_at: '2026-11-01T10:00:00Z' })]
		);
		assert.equal(q[0].attemptCount, 3);
		assert.equal(q[0].nextAttemptAt, '2026-11-02T00:00:00Z');
		assert.equal(q[0].failureCount, 2);
		const bare = buildDunningQueue([{ id: 'agency-2', name: 'Two', email: 'b@x.com', plan: 'Solo', pastDueSince: null }], []);
		assert.equal(bare[0].amountDueCents, null);
	});
	it('disputes dedupe by id (latest event wins) and sort open first', () => {
		const d = summarizeDisputes([
			{ event_type: 'charge.dispute.created', dispute_id: 'dp_1', dispute_status: 'needs_response', dispute_due_by: '2026-11-20T00:00:00Z', event_created_at: '2026-10-30T10:00:00Z', amount_cents: 9900 },
			{ event_type: 'charge.dispute.created', dispute_id: 'dp_2', dispute_status: 'needs_response', dispute_due_by: '2026-11-10T00:00:00Z', event_created_at: '2026-10-29T10:00:00Z', amount_cents: 2900 },
			{ event_type: 'charge.dispute.closed', dispute_id: 'dp_2', dispute_status: 'lost', dispute_due_by: '2026-11-10T00:00:00Z', event_created_at: '2026-11-01T10:00:00Z', amount_cents: 2900 }
		]);
		assert.equal(d.length, 2);
		assert.equal(d[0].dispute_id, 'dp_1');
		assert.equal(d[1].dispute_status, 'lost');
	});
});

describe('ledger row mapping (pure)', () => {
	it('invoice events map amounts by type and convert unix times', () => {
		const row = dunningRowFromInvoiceEvent(
			{
				id: 'evt_1',
				type: 'invoice.payment_failed',
				created: 1761844800,
				data: {
					object: {
						id: 'in_1',
						customer: 'cus_1',
						subscription: 'sub_1',
						amount_due: 4900,
						amount_paid: 0,
						attempt_count: 2,
						next_payment_attempt: 1762104000,
						currency: 'usd'
					}
				}
			},
			{ agencyId: 'agency-1', declineCode: 'insufficient_funds' }
		);
		assert.equal(row.amount_cents, 4900);
		assert.equal(row.attempt_count, 2);
		assert.equal(row.next_attempt_at, '2025-11-02T17:20:00.000Z');
		assert.equal(row.decline_code, 'insufficient_funds');
		const ok = dunningRowFromInvoiceEvent(
			{ id: 'evt_2', type: 'invoice.payment_succeeded', created: 1761844800, data: { object: { id: 'in_1', amount_paid: 4900, amount_due: 0, attempt_count: 2 } } },
			{ agencyId: 'agency-1' }
		);
		assert.equal(ok.amount_cents, 4900);
		assert.equal(ok.decline_code, null);
	});
	it('dispute events map the deadline', () => {
		const row = dunningRowFromDisputeEvent(
			{ id: 'evt_3', type: 'charge.dispute.created', created: 1761844800, data: { object: { id: 'dp_1', amount: 9900, currency: 'usd', status: 'needs_response', evidence_details: { due_by: 1763596800 } } } },
			{ agencyId: 'agency-1', customerId: 'cus_1' }
		);
		assert.equal(row.dispute_id, 'dp_1');
		assert.ok(row.dispute_due_by.startsWith('2025-'));
	});
});

describe('storage + webhook wiring', () => {
	it('migration 061 creates the ledger, server-only, keyed on the Stripe event id', () => {
		const sql = read('../migrations/061_platform_dunning_events.sql');
		assert.match(sql, /create table if not exists public\.platform_dunning_events/);
		assert.match(sql, /stripe_event_id  text not null unique/);
		assert.match(sql, /alter table public\.platform_dunning_events enable row level security/);
	});
	it('the webhook records all four event kinds, studio-resolved', () => {
		const hook = read('../src/routes/api/webhooks/stripe/+server.js');
		assert.match(hook, /from '\$lib\/dunningLedger\.js'/);
		assert.equal((hook.match(/recordDunningEvent\(admin, dunningRowFrom/g) ?? []).length, 4);
		assert.match(hook, /case 'charge\.dispute\.closed':/);
	});
	it('the view is stream 1 only and links from the observatory', () => {
		const page = read('../src/routes/admin/dunning/+page.svelte');
		assert.match(page, /Studios failing to pay Mise/);
		assert.match(page, /Recording began with the deploy that shipped this page/);
		assert.match(page, /No studios are past due\./);
		const admin = read('../src/routes/admin/+page.svelte');
		assert.match(admin, /href="\/admin\/dunning"/);
		const server = read('../src/routes/admin/dunning/+page.server.js');
		assert.match(server, /requireRoles\(role, \[ROLE_ADMIN\]/);
	});
});
