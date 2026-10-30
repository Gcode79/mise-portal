// tests/w2-6-webhooks.test.mjs
//
// W2-6: webhook health, display-only. Counts come from
// processed_stripe_events claims (written AFTER successful
// handling) via the webhook_event_stats view; the W2-2 ledger
// rides alongside. The acceptance's heart is the labeled blind
// spots: failed deliveries leave no claim row, payloads were never
// stored, Stripe-side attempts live only in Stripe, handler logs
// are not retained — and NO health score is computed.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { shapeWebhookStats, summarizeLedgerEvents } from '../src/lib/webhookHealth.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('shapeWebhookStats', () => {
	it('aggregates view rows (bigint strings coerced) and sorts by recency', () => {
		const s = shapeWebhookStats([
			{ type: 'invoice.payment_succeeded', total: '12', last_24h: '1', last_7d: '4', last_at: '2026-10-29T10:00:00Z' },
			{ type: 'checkout.session.completed', total: '30', last_24h: '3', last_7d: '9', last_at: '2026-10-30T09:00:00Z' }
		]);
		assert.equal(s.totalEvents, 42);
		assert.equal(s.last24h, 4);
		assert.equal(s.last7d, 13);
		assert.equal(s.typeCount, 2);
		assert.equal(s.types[0].type, 'checkout.session.completed');
		assert.equal(s.lastEventAt, '2026-10-30T09:00:00Z');
	});
	it('an empty claim table reads as zeros, not errors', () => {
		const s = shapeWebhookStats([]);
		assert.equal(s.totalEvents, 0);
		assert.equal(s.lastEventAt, null);
	});
	it('ledger events count per type with latest stamp', () => {
		const l = summarizeLedgerEvents([
			{ event_type: 'invoice.payment_failed', event_created_at: '2026-10-30T08:00:00Z' },
			{ event_type: 'invoice.payment_failed', event_created_at: '2026-10-30T09:00:00Z' },
			{ event_type: 'charge.dispute.created', event_created_at: '2026-10-29T09:00:00Z' }
		]);
		assert.equal(l[0].type, 'invoice.payment_failed');
		assert.equal(l[0].count, 2);
		assert.equal(l[0].lastAt, '2026-10-30T09:00:00Z');
	});
});

describe('storage + page contract', () => {
	it('migration 063 builds the stats view over the claims table', () => {
		const sql = read('../migrations/063_webhook_event_stats.sql');
		assert.match(sql, /create or replace view public\.webhook_event_stats/);
		assert.match(sql, /from public\.processed_stripe_events/);
		assert.match(sql, /interval '24 hours'/);
		assert.match(sql, /interval '7 days'/);
	});
	it('the page labels its blind spots and computes no score', () => {
		const page = read('../src/routes/admin/webhooks/+page.svelte');
		assert.match(page, /What this page cannot see/);
		assert.match(page, /Failed deliveries\./);
		assert.match(page, /dashboard\.stripe\.com\/webhooks/);
		assert.match(page, /not retained/);
		assert.ok(!page.toLowerCase().includes('health score is'));
		const server = read('../src/routes/admin/webhooks/+page.server.js');
		assert.match(server, /requireRoles\(role, \[ROLE_ADMIN\]/);
		assert.match(server, /from\('webhook_event_stats'\)/);
	});
	it('the observatory links both display panels', () => {
		const admin = read('../src/routes/admin/+page.svelte');
		assert.match(admin, /href="\/admin\/webhooks"/);
		assert.match(admin, /href="\/admin\/pulse"/);
	});
});
