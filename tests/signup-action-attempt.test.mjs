// tests/signup-action-attempt.test.mjs
//
// Route-level regression tests for Fix 1 revision: attempt identity must
// survive the REAL action failure path. When the signup action returns
// fail(), SvelteKit re-runs load — which mints a FRESH attemptId — and
// re-renders the form. Unless the action returns the accepted attemptId in
// its fail payload and the form prefers it, a retry after an error arrives
// under a new identity and creates a second Stripe customer.
//
// These tests execute the REAL load/actions from
// src/routes/signup/+page.server.js. Mechanism:
//  - env comes from process.env (serverEnv() falls back to it because the
//    harness $app/server double throws outside a request); the feature
//    flags are pinned OFF via their env overrides so no Supabase client
//    is ever constructed;
//  - the action constructs `new Stripe(key)` from the bare 'stripe'
//    package, which the shared harness does NOT substitute — so this file
//    registers tests/helpers/stripe-alias-hooks.mjs, redirecting 'stripe'
//    to the in-memory fake in tests/helpers/fake-stripe.mjs, BEFORE
//    importing the route module. No network, no real Stripe, no secrets.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register(new URL('./helpers/stripe-alias-hooks.mjs', import.meta.url));

import { fakeStripeState, resetFakeStripe } from './helpers/fake-stripe.mjs';

const { load, actions } = await import('../src/routes/signup/+page.server.js');

const ATTEMPT_ID = '123e4567-e89b-42d3-a456-426614174000';
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ENV_KEYS = [
	'STRIPE_SECRET_KEY',
	'STRIPE_PRICE_SOLO',
	'STRIPE_PRICE_STUDIO',
	'STRIPE_PRICE_WHITELABEL',
	'FEATURE_MISE_PARTNERS',
	'FEATURE_WHITELABEL_LAUNCH',
	'FEATURE_NO_CARD_TRIAL'
];

beforeEach(() => {
	resetFakeStripe();
	process.env.STRIPE_SECRET_KEY = 'sk_test_fake_not_real';
	process.env.STRIPE_PRICE_SOLO = 'price_fake_solo';
	process.env.STRIPE_PRICE_STUDIO = 'price_fake_studio';
	process.env.STRIPE_PRICE_WHITELABEL = 'price_fake_whitelabel';
	// Non-empty override strings pin the flags off without a DB lookup.
	process.env.FEATURE_MISE_PARTNERS = 'off';
	process.env.FEATURE_WHITELABEL_LAUNCH = 'off';
	process.env.FEATURE_NO_CARD_TRIAL = 'off';
});

afterEach(() => {
	for (const key of ENV_KEYS) delete process.env[key];
});

/** @param {Record<string, string>} fields */
function submit(fields) {
	const formData = new FormData();
	for (const [name, value] of Object.entries(fields)) formData.set(name, value);
	const request = new Request('https://miseportal.example/signup?/signup', {
		method: 'POST',
		headers: { 'user-agent': 'RouteTest/1.0' },
		body: formData
	});
	return actions.signup({ request, url: new URL('https://miseportal.example/signup') });
}

const VALID = {
	email: 'buyer@example.com',
	plan: 'studio',
	terms_agreed: 'on',
	attempt_id: ATTEMPT_ID
};

test('load mints a UUID-shaped attemptId for the form', async () => {
	const data = await load({
		url: new URL('https://miseportal.example/signup?plan=studio'),
		cookies: { get: () => undefined }
	});
	assert.match(data.attemptId, UUID_SHAPE);
});

test('i. validation failure returns the SAME attemptId that was posted', async () => {
	// No terms_agreed -> the terms validation fail path.
	const { terms_agreed: _omit, ...noTerms } = VALID;
	const result = await submit(noTerms);
	assert.equal(result.status, 400);
	assert.match(result.data.error, /agree to the Terms/);
	assert.equal(result.data.attemptId, ATTEMPT_ID, 'fail payload must carry the posted attemptId');
	assert.equal(fakeStripeState.customerCreates, 0, 'validation failure happens before Stripe');
	assert.equal(fakeStripeState.sessionCreates, 0);
});

test('ii. Stripe failure during checkout returns the SAME attemptId', async () => {
	fakeStripeState.failNextSessionCreate = true;
	const result = await submit(VALID);
	assert.equal(result.status, 500);
	assert.match(result.data.error, /Could not start checkout/);
	assert.equal(result.data.attemptId, ATTEMPT_ID, 'the 500 fail payload must carry the posted attemptId');
});

test('iii. fail -> resubmit with the returned attemptId creates exactly one customer and one session', async () => {
	fakeStripeState.failNextSessionCreate = true;
	const first = await submit(VALID);
	assert.equal(first.status, 500);
	assert.equal(fakeStripeState.customerCreates, 1, 'the customer was created before the failure');
	assert.equal(fakeStripeState.sessionCreates, 0);

	// The re-rendered form carries form.attemptId (this payload), NOT the
	// fresh token the re-run load minted — resubmit with exactly that.
	let redirectErr = null;
	try {
		await submit({ ...VALID, attempt_id: first.data.attemptId });
	} catch (err) {
		redirectErr = err;
	}
	assert.ok(redirectErr, 'a successful signup throws the checkout redirect');
	assert.equal(redirectErr.status, 303);
	assert.equal(redirectErr.location, 'https://checkout.stripe.test/pay/cs_fake_1');
	assert.equal(fakeStripeState.customerCreates, 1, 'no second customer across the retry');
	assert.equal(fakeStripeState.sessionCreates, 1, 'exactly one session across the retry');
	assert.equal(fakeStripeState.updates.length, 1, 'consent written once, on the successful try');
});
