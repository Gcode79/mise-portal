// tests/signup-action-attempt.test.mjs
//
// Route-level regression tests for Fix 1: attempt identity must survive
// the REAL action failure path, and the posted attempt token must be
// BOUND to the attempt — not merely fresh. When the signup action
// returns fail(), SvelteKit re-runs load — which mints a FRESH token —
// and re-renders the form. Unless the action returns the accepted token
// trio in its fail payload and the form prefers it, a retry after an
// error arrives under a new identity and creates a second Stripe
// customer.
//
// The token is a trio (attempt_id, attempt_issued_at, attempt_sig): the
// action trusts the posted attemptId only when the HMAC signature binds
// the issuance stamp to it AND the stamp is fresh (>5 min future or
// >24 h old is rejected). Tampered, transplanted, or expired tokens fall
// back to a fresh server-minted token for that request — the posted
// values are never trusted unsigned, which the fallback tests below
// observe through the session's attempt_issued_at create metadata.
//
// These tests execute the REAL load/actions from
// src/routes/signup/+page.server.js. Mechanism:
//  - env comes from process.env (serverEnv() falls back to it because
//    the harness $app/server double throws outside a request); the
//    feature flags are pinned OFF via their env overrides so no Supabase
//    client is ever constructed;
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
import { mintAttemptToken, signAttemptToken, validateAttemptToken } from '../src/lib/attemptToken.js';

const { load, actions } = await import('../src/routes/signup/+page.server.js');

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIG_SHAPE = /^[0-9a-f]{64}$/;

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

const secret = () => process.env.STRIPE_SECRET_KEY;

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

/** Mints a valid token trio and returns the form fields + the trio. */
async function validForm() {
	const trio = await mintAttemptToken(secret());
	return {
		trio,
		fields: {
			email: 'buyer@example.com',
			plan: 'studio',
			terms_agreed: 'on',
			attempt_id: trio.attemptId,
			attempt_issued_at: trio.attemptIssuedAt,
			attempt_sig: trio.attemptSig
		}
	};
}

/** Asserts a fail payload carries exactly the posted token trio. */
function assertTrioReturned(data, trio) {
	assert.equal(data.attemptId, trio.attemptId, 'fail payload returns the accepted attemptId');
	assert.equal(data.attemptIssuedAt, trio.attemptIssuedAt, 'fail payload returns the accepted attemptIssuedAt');
	assert.equal(data.attemptSig, trio.attemptSig, 'fail payload returns the accepted attemptSig');
}

/** Asserts an attempt_issued_at is a fresh server stamp (the fallback). */
function assertFreshServerStamp(iso, label) {
	const ms = Date.parse(iso);
	assert.ok(!Number.isNaN(ms), `${label}: attempt_issued_at parses`);
	assert.ok(Math.abs(ms - Date.now()) < 120_000, `${label}: attempt_issued_at is the fresh server fallback`);
}

test('load mints a signed attempt token trio for the form', async () => {
	const data = await load({
		url: new URL('https://miseportal.example/signup?plan=studio'),
		cookies: { get: () => undefined }
	});
	assert.match(data.attemptId, UUID_SHAPE);
	assert.match(data.attemptSig, SIG_SHAPE);
	assertFreshServerStamp(data.attemptIssuedAt, 'load');
	assert.equal(await validateAttemptToken(secret(), data), true, 'the minted trio validates');
});

test('i. validation failure returns the SAME token trio that was posted', async () => {
	const { trio, fields } = await validForm();
	const { terms_agreed: _omit, ...noTerms } = fields;
	const result = await submit(noTerms);
	assert.equal(result.status, 400);
	assert.match(result.data.error, /agree to the Terms/);
	assertTrioReturned(result.data, trio);
	assert.equal(fakeStripeState.customerCreates, 0, 'validation failure happens before Stripe');
	assert.equal(fakeStripeState.sessionCreates, 0);
});

test('ii. Stripe failure during checkout returns the SAME token trio', async () => {
	const { trio, fields } = await validForm();
	fakeStripeState.failNextSessionCreate = true;
	const result = await submit(fields);
	assert.equal(result.status, 500);
	assert.match(result.data.error, /Could not start checkout/);
	assertTrioReturned(result.data, trio);
});

test('iii. fail -> resubmit with the returned trio creates exactly one customer and one session', async () => {
	const { trio, fields } = await validForm();
	fakeStripeState.failNextSessionCreate = true;
	const first = await submit(fields);
	assert.equal(first.status, 500);
	assert.equal(fakeStripeState.customerCreates, 1, 'the customer was created before the failure');
	assert.equal(fakeStripeState.sessionCreates, 0);

	// The re-rendered form carries form.attemptId / form.attemptIssuedAt /
	// form.attemptSig (this payload), NOT the fresh token the re-run load
	// minted — resubmit with exactly those values.
	let redirectErr = null;
	try {
		await submit({
			...fields,
			attempt_id: first.data.attemptId,
			attempt_issued_at: first.data.attemptIssuedAt,
			attempt_sig: first.data.attemptSig
		});
	} catch (err) {
		redirectErr = err;
	}
	assert.ok(redirectErr, 'a successful signup throws the checkout redirect');
	assert.equal(redirectErr.status, 303);
	assert.equal(redirectErr.location, 'https://checkout.stripe.test/pay/cs_fake_1');
	assert.equal(fakeStripeState.customerCreates, 1, 'no second customer across the retry');
	assert.equal(fakeStripeState.sessionCreates, 1, 'exactly one session across the retry');
	assert.equal(fakeStripeState.updates.length, 1, 'consent written once, on the successful try');
	// The valid token's issuance stamp lands in the session create
	// metadata (and rides the consent update's full metadata set).
	assert.equal(fakeStripeState.lastSessionParams.metadata.attempt_issued_at, trio.attemptIssuedAt);
	assert.equal(fakeStripeState.updates[0].params.metadata.attempt_issued_at, trio.attemptIssuedAt);
	assert.ok(fakeStripeState.updates[0].params.metadata.consent_at, 'the consent update carries this submission\u2019s consent_at stamp');
});

test('iv. tampered attempt_issued_at (signature mismatch) falls back to a server-minted token', async () => {
	const { fields } = await validForm();
	// A fresh-looking stamp the signature does NOT cover: freshness alone
	// must not bind it to the attemptId.
	const tampered = new Date(Date.now() - 60_000).toISOString();
	let redirectErr = null;
	try {
		await submit({ ...fields, attempt_issued_at: tampered });
	} catch (err) {
		redirectErr = err;
	}
	assert.ok(redirectErr, 'fallback mode still completes the signup');
	assert.equal(redirectErr.status, 303);
	const issuedAt = fakeStripeState.lastSessionParams.metadata.attempt_issued_at;
	assert.notEqual(issuedAt, tampered, 'the posted tampered stamp is never trusted');
	assertFreshServerStamp(issuedAt, 'tampered');
});

test('v. a stamp + signature transplanted from a different token falls back', async () => {
	const a = await validForm();
	const b = await validForm();
	let redirectErr = null;
	try {
		// attempt_id from A, but issued_at + sig from B: the signature
		// binds B's stamp to B's id, not to A's.
		await submit({ ...a.fields, attempt_issued_at: b.trio.attemptIssuedAt, attempt_sig: b.trio.attemptSig });
	} catch (err) {
		redirectErr = err;
	}
	assert.ok(redirectErr, 'fallback mode still completes the signup');
	assert.equal(redirectErr.status, 303);
	const issuedAt = fakeStripeState.lastSessionParams.metadata.attempt_issued_at;
	assert.notEqual(issuedAt, b.trio.attemptIssuedAt, 'the transplanted stamp is never trusted');
	assertFreshServerStamp(issuedAt, 'transplant');
});

test('vi. an expired stamp (validly signed, >24h old) falls back', async () => {
	const attemptId = crypto.randomUUID();
	const expired = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
	const attemptSig = await signAttemptToken(secret(), attemptId, expired);
	let redirectErr = null;
	try {
		await submit({
			email: 'buyer@example.com',
			plan: 'studio',
			terms_agreed: 'on',
			attempt_id: attemptId,
			attempt_issued_at: expired,
			attempt_sig: attemptSig
		});
	} catch (err) {
		redirectErr = err;
	}
	assert.ok(redirectErr, 'fallback mode still completes the signup');
	assert.equal(redirectErr.status, 303);
	const issuedAt = fakeStripeState.lastSessionParams.metadata.attempt_issued_at;
	assert.notEqual(issuedAt, expired, 'the expired stamp is never trusted');
	assertFreshServerStamp(issuedAt, 'expired');
});

test('vii. a future-dated stamp (validly signed, >5min ahead) falls back', async () => {
	const attemptId = crypto.randomUUID();
	const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
	const attemptSig = await signAttemptToken(secret(), attemptId, future);
	let redirectErr = null;
	try {
		await submit({
			email: 'buyer@example.com',
			plan: 'studio',
			terms_agreed: 'on',
			attempt_id: attemptId,
			attempt_issued_at: future,
			attempt_sig: attemptSig
		});
	} catch (err) {
		redirectErr = err;
	}
	assert.ok(redirectErr, 'fallback mode still completes the signup');
	assert.equal(redirectErr.status, 303);
	const issuedAt = fakeStripeState.lastSessionParams.metadata.attempt_issued_at;
	assert.notEqual(issuedAt, future, 'the future-dated stamp is never trusted');
	assertFreshServerStamp(issuedAt, 'future');
});
