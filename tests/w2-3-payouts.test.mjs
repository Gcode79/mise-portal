// tests/w2-3-payouts.test.mjs
//
// W2-3: the studio Payouts view — the Payouts side of the Billing /
// Payouts split. It reads the studio's OWN Connect (Express) account
// (balance + payouts via the platform key with the Stripe-Account
// header); the studio's subscription (Billing) is never read here.
//
// The embedded-components evaluation is recorded in the goal files:
// Stripe's Payouts component fits Express in principle, but mounting
// it needs the production publishable key set + embedded components
// enabled on the platform's Connect settings — two facts this
// codebase cannot prove. The mirror reads the same API the
// component reads. These pins hold the shaping math, the honest
// states, and the split.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { balanceByCurrency, summarizePayouts, payoutScheduleLabel } from '../src/lib/payouts.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('balance + payout shaping', () => {
	it('balance buckets sum per currency', () => {
		const b = balanceByCurrency({
			available: [{ amount: 12000, currency: 'usd' }, { amount: 300, currency: 'usd' }],
			pending: [{ amount: 4900, currency: 'usd' }, { amount: 700, currency: 'eur' }]
		});
		assert.deepEqual(b, [
			{ currency: 'usd', availableCents: 12300, pendingCents: 4900 },
			{ currency: 'eur', availableCents: 0, pendingCents: 700 }
		]);
		assert.deepEqual(balanceByCurrency(null), []);
	});
	it('in-flight = pending + in_transit; paid totals separately; next arrival is earliest in-flight', () => {
		const s = summarizePayouts([
			{ id: 'po_3', amount: 5000, currency: 'usd', status: 'paid', created: 1761844800, arrival_date: 1761931200 },
			{ id: 'po_2', amount: 4900, currency: 'usd', status: 'in_transit', created: 1761760000, arrival_date: 1762104000 },
			{ id: 'po_1', amount: 2900, currency: 'usd', status: 'pending', created: 1761670000, arrival_date: 1762010000 },
			{ id: 'po_0', amount: 1000, currency: 'usd', status: 'failed', created: 1761580000, arrival_date: 1761670000 }
		]);
		assert.equal(s.inFlightCents, 7800);
		assert.equal(s.paidTotalCents, 5000);
		assert.equal(s.failedCount, 1);
		assert.equal(s.nextArrival, new Date(1762010000 * 1000).toISOString());
		assert.equal(s.rows[0].status, 'paid');
	});
	it('schedule label derives from the account settings', () => {
		assert.equal(
			payoutScheduleLabel({ settings: { payouts: { schedule: { interval: 'daily', delay_days: 2 } } } }),
			'Payouts run daily, about 2 days after a payment clears.'
		);
		assert.equal(
			payoutScheduleLabel({ settings: { payouts: { schedule: { interval: 'manual' } } } }),
			'Payouts are manual on this account.'
		);
		assert.equal(payoutScheduleLabel({}), null);
	});
});

describe('the view contract', () => {
	it('states: no account -> connect prompt; not onboarded -> finish setup; never an empty table', () => {
		const server = read('../src/routes/payouts/+page.server.js');
		assert.match(server, /if \(!accountId\) return \{ state: 'not_connected' \};/);
		assert.match(server, /state: 'not_onboarded'/);
		assert.match(server, /account\.payouts_enabled !== true/);
		const page = read('../src/routes/payouts/+page.svelte');
		assert.match(page, /Connect Stripe to get paid/);
		assert.match(page, /href="\/api\/connect\/onboard"/);
		assert.match(page, /this is not an empty history/);
	});
	it('reads ONLY the connected account (the split): Stripe-Account header, no subscription reads', () => {
		const server = read('../src/routes/payouts/+page.server.js');
		assert.match(server, /stripeAccount: accountId/);
		assert.match(server, /stripe\.balance\.retrieve/);
		assert.match(server, /stripe\.payouts\.list/);
		assert.ok(!server.includes('subscriptions.list'));
		assert.ok(!server.includes('stripe_customer_id'));
		assert.match(server, /requireRoles\(role, \[ROLE_ADMIN, ROLE_AGENCY\]/);
	});
	it('the sidebar carries the door, outside the Settings group', () => {
		const sidebar = read('../src/lib/components/AppSidebar.svelte');
		const payoutsAt = sidebar.indexOf('href="/payouts"');
		const settingsGroupAt = sidebar.indexOf("toggleGroup('settings')");
		assert.ok(payoutsAt > 0 && payoutsAt < settingsGroupAt);
	});
});
