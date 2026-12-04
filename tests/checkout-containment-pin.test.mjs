// tests/checkout-containment-pin.test.mjs
//
// CONTAINMENT REGRESSION PIN (commissioned at the containment closure,
// 2026-12-04; the outstanding item recorded when PR #224's release closed).
//
// Pins the LINKAGE CONTAINMENT behavior (2026-11-15, owner-frozen): a
// completed checkout (checkout.session.completed) is untrusted purchase
// EVIDENCE ONLY. While applyPendingGrants stands frozen, delivering the
// event must write NOTHING to the account tables — no users writes, no
// pending_agency_grants rows, no terms_acceptances rows, no entitlement
// or subscription-state changes. The single permitted write is the
// handled-event claim in processed_stripe_events, which the handler
// already performs for every handled event.
//
// Harness follows tests/stripe-webhook-shapes.test.mjs: the real route
// source runs with its imports stripped and dependencies injected. The
// admin client is a RECORDER — every table access and every write verb
// is logged — and the REAL claimStripeEvent runs against it, so the one
// permitted write is observed, not assumed.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import * as plans from '../src/lib/stripePlans.js';
import { claimStripeEvent } from '../src/lib/stripeWebhook.js';
import { applyPendingGrants } from '../src/lib/grants.js';

const ACCOUNT_TABLES = ['users', 'pending_agency_grants', 'terms_acceptances'];

function makeRecordingAdmin() {
	const accesses = [];
	const writes = [];
	const query = (table) => {
		const q = {
			insert(payload) { writes.push({ table, verb: 'insert', payload }); return q; },
			update(payload) { writes.push({ table, verb: 'update', payload }); return q; },
			upsert(payload) { writes.push({ table, verb: 'upsert', payload }); return q; },
			delete() { writes.push({ table, verb: 'delete' }); return q; },
			select() { return q; },
			eq() { return q; },
			neq() { return q; },
			in() { return q; },
			order() { return q; },
			limit() { return q; },
			async maybeSingle() { return { data: null, error: null }; },
			async single() { return { data: null, error: null }; },
			then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); }
		};
		return q;
	};
	const admin = {
		from(table) { accesses.push(table); return query(table); }
	};
	return { admin, accesses, writes };
}

const routeSource = (await readFile(new URL('../src/routes/api/webhooks/stripe/+server.js', import.meta.url), 'utf8'))
	.replace(/^import .*;\n/gm, '')
	.replace('export const POST', 'const POST');

async function deliver(object) {
	const { admin, accesses, writes } = makeRecordingAdmin();
	class Stripe {
		webhooks = { constructEventAsync: async () => ({ id: 'evt_pin', type: 'checkout.session.completed', created: 1794000000, data: { object } }) };
		subscriptions = {
			retrieve: async () => ({ metadata: {}, items: { data: [{ price: { id: 'price_studio_pin' } }] } })
		};
		charges = { retrieve: async () => ({ customer: 'cus_pin' }) };
	}
	// Stripe.errors is referenced by the route's catch — provide the class.
	Stripe.errors = { StripeSignatureVerificationError: class extends Error {} };
	const dependencies = {
		...plans,
		Stripe,
		json: (body, init) => new Response(JSON.stringify(body), init),
		serverEnv: () => ({
			env: {
				STRIPE_SECRET_KEY: 'synthetic',
				STRIPE_WEBHOOK_SECRET: 'synthetic',
				STRIPE_PRICE_STUDIO: 'price_studio_pin'
			}
		}),
		getAdminClient: () => admin,
		claimStripeEvent,
		isFeatureEnabled: async () => true,
		FLAG_MISE_PARTNERS: 'mise_partners',
		ROLE_ADMIN: 'admin',
		normalizeRefCode: () => null,
		notifyStudioPaymentFailed: async () => {},
		notifyStudioPaymentRecovered: async () => {},
		recordAttributionForFirstPayment: async () => null,
		clawbackAttribution: async () => true,
		recordDunningEvent: async () => {},
		dunningRowFromInvoiceEvent: () => null,
		dunningRowFromDisputeEvent: () => null
	};
	const post = new Function(...Object.keys(dependencies), routeSource + '\nreturn POST;')(...Object.values(dependencies));
	const response = await post({
		request: new Request('https://example.test/webhook', {
			method: 'POST',
			headers: { 'stripe-signature': 'synthetic' },
			body: '{}'
		})
	});
	return { response, accesses, writes };
}

function assertContained(label, { response, accesses, writes }, { claimExpected = true } = {}) {
	assert.equal(response.status, 200, `${label}: webhook acknowledges the delivery`);
	for (const table of ACCOUNT_TABLES) {
		assert.ok(!accesses.includes(table), `${label}: handler must not touch ${table} at all (saw: ${accesses.join(', ') || 'none'})`);
	}
	const nonClaimWrites = writes.filter((w) => w.table !== 'processed_stripe_events');
	assert.deepEqual(nonClaimWrites, [], `${label}: the only permitted write is the event claim; saw ${JSON.stringify(writes)}`);
	const claims = writes.filter((w) => w.table === 'processed_stripe_events' && w.verb === 'insert');
	assert.equal(claims.length, claimExpected ? 1 : 0, `${label}: expected ${claimExpected ? 'exactly one' : 'no'} claim write; saw ${JSON.stringify(writes)}`);
}

test('pin: app-checkout shape (metadata email + plan) writes nothing to account tables', async () => {
	const result = await deliver({
		id: 'cs_pin_app',
		customer: 'cus_pin',
		metadata: { email: 'Buyer@Example.com', plan: 'studio' },
		customer_details: { email: 'Buyer@Example.com' }
	});
	assertContained('app-checkout', result);
});

test('pin: Payment Link shape (no metadata; plan resolved from subscription price) writes nothing', async () => {
	const result = await deliver({
		id: 'cs_pin_link',
		customer: 'cus_pin',
		subscription: 'sub_pin',
		metadata: {},
		customer_details: { email: 'link-buyer@example.com' }
	});
	assertContained('payment-link', result);
});

test('pin: missing-email shape writes nothing to account tables', async () => {
	const result = await deliver({ id: 'cs_pin_anon', customer: 'cus_pin', metadata: {} });
	assertContained('missing-email', result);
});

test('pin: invoice-metadata sessions are skipped entirely — no claim, no writes', async () => {
	const result = await deliver({
		id: 'cs_pin_invoice',
		customer: 'cus_pin',
		metadata: { invoice_id: 'in_pin', email: 'buyer@example.com', plan: 'studio' }
	});
	assertContained('invoice-metadata', result, { claimExpected: false });
});

test('pin: applyPendingGrants is frozen — returns null and never touches the database', async () => {
	const { admin, accesses, writes } = makeRecordingAdmin();
	const result = await applyPendingGrants(admin, { id: 'user_pin', email: 'buyer@example.com' });
	assert.equal(result, null);
	assert.deepEqual(accesses, [], 'the frozen grant path must not query any table');
	assert.deepEqual(writes, [], 'the frozen grant path must not write any table');
});

test('pin (source): the checkout case carries the containment rule and no account-table access', async () => {
	const src = await readFile(new URL('../src/routes/api/webhooks/stripe/+server.js', import.meta.url), 'utf8');
	const start = src.indexOf("case 'checkout.session.completed'");
	const end = src.indexOf("case '", start + 10);
	assert.ok(start > -1 && end > start, 'checkout case located');
	const block = src.slice(start, end);
	assert.match(block, /LINKAGE CONTAINMENT/);
	assert.ok(!/\.from\(/.test(block), 'the checkout case must not query any table');
	assert.ok(!/\.(insert|update|upsert|delete)\(/.test(block), 'the checkout case must not write');
	const grants = await readFile(new URL('../src/lib/grants.js', import.meta.url), 'utf8');
	const body = grants.slice(grants.indexOf('export async function applyPendingGrants'));
	assert.match(body, /containment freeze/);
	assert.ok(!/\.from\(/.test(body), 'applyPendingGrants must not query any table while frozen');
});
