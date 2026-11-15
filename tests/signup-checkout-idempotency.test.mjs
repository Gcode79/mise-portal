// tests/signup-checkout-idempotency.test.mjs
//
// Signup duplicate-attempt protection (Fix 1). Pure — the Stripe client is
// an in-memory fake implementing real idempotency semantics; no network,
// no real Stripe, no env secrets.
// Run with: npm test  (node --test tests/)
//
// Covers createSignupCheckout ($lib/signupCheckout.js):
//  a. concurrent duplicate submissions with one attemptId create exactly
//     one customer and one session, and both callers get the same session;
//  b. a sequential retry with the same attemptId still creates nothing new;
//  c. a partial failure (session create throws after the customer exists)
//     followed by a retry reuses the customer — customers.create runs once;
//  d. a legitimate later attempt (new attemptId) creates a second session;
//  e. consent fields land via sessions.update, never in create-time
//     metadata (they differ per request and would break idempotent replay);
//  f. referral discount + 7-day trial shape are preserved;
//  g. a plan change under the same attemptId creates a NEW session for the
//     new plan (param-aware keys) — no idempotency_error, no stale replay;
//  h. an email change under the same attemptId creates a new customer and
//     session for the corrected email;
//  i. a sessions.update failure fails the attempt (no session returned);
//     the retry replays the create (still one session) and lands consent;
//  j. different attemptIds never replay each other, even with identical
//     email + plan;
//  k. a retry after consent already landed does NOT repeat the update —
//     the first attempt's consent_at stands, even when the retry submits
//     a different consent timestamp;
//  l. when the first attempt's update throws, the retry finds no consent
//     on the session (via retrieve) and lands the update then.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createSignupCheckout } from '$lib/signupCheckout.js';

// ---------------------------------------------------------------------------
// In-memory Stripe fake with real idempotency semantics:
//  - per idempotency key, the first request's promise is stored (with a
//    hash of its params) synchronously, so a concurrent duplicate with the
//    same key attaches to the in-flight request instead of re-executing;
//  - same key + same params  -> stored response is returned (replay);
//  - same key + other params  -> throws an idempotency_error, like Stripe;
//  - a failed create stores nothing, so a retry with the same key
//    re-executes (this is what makes the partial-failure retry work).
// Session state mirrors real Stripe: sessions persist server-side, an
// idempotent create replay returns the ORIGINAL create-time response
// (metadata as it was at creation — consent fields absent), while
// sessions.retrieve returns the session's CURRENT stored metadata
// (consent present once an update has landed). sessions.update calls are
// counted via state.updates (one entry per call, including failed ones).
// ---------------------------------------------------------------------------
function makeFakeStripe() {
	const store = new Map(); // idempotencyKey -> { paramsHash, promise }
	const sessionsById = new Map(); // session id -> stored session record
	const state = {
		customerCreates: 0,
		sessionCreates: 0,
		updates: [],
		failNextSessionCreate: false,
		failNextSessionUpdate: false,
		lastCustomerParams: null,
		lastSessionParams: null
	};

	const hash = (v) => JSON.stringify(v);

	async function idempotent(kind, params, options, execute) {
		const key = options?.idempotencyKey;
		if (!key) return execute();
		const existing = store.get(key);
		if (existing) {
			if (existing.paramsHash !== hash(params)) {
				const err = new Error(`Keys for idempotent requests can only be used with the same parameters they were first used with. (${kind})`);
				// @ts-expect-error - mimicking the Stripe error shape
				err.type = 'idempotency_error';
				throw err;
			}
			return existing.promise;
		}
		const entry = { paramsHash: hash(params), promise: null };
		entry.promise = (async () => {
			try {
				return await execute();
			} catch (err) {
				store.delete(key);
				throw err;
			}
		})();
		store.set(key, entry);
		return entry.promise;
	}

	const stripe = {
		customers: {
			create: (params, options) =>
				idempotent('customers.create', params, options, async () => {
					state.customerCreates += 1;
					state.lastCustomerParams = params;
					return { id: `cus_fake_${state.customerCreates}`, email: params.email };
				})
		},
		checkout: {
			sessions: {
				create: (params, options) =>
					idempotent('checkout.sessions.create', params, options, async () => {
						if (state.failNextSessionCreate) {
							state.failNextSessionCreate = false;
							throw new Error('injected sessions.create failure');
						}
						state.sessionCreates += 1;
						state.lastSessionParams = params;
						const record = {
							id: `cs_fake_${state.sessionCreates}`,
							url: `https://checkout.stripe.test/pay/cs_fake_${state.sessionCreates}`,
							customer: params.customer,
							metadata: { ...params.metadata }
						};
						sessionsById.set(record.id, record);
						// Snapshot of create-time state: later updates mutate
						// the stored record, never this response — including
						// when the response is replayed idempotently.
						return { ...record, metadata: { ...record.metadata } };
					}),
				retrieve: async (id) => {
					const record = sessionsById.get(id);
					if (!record) throw new Error(`No such checkout session: ${id}`);
					return { ...record, metadata: { ...record.metadata } };
				},
				update: async (id, params) => {
					state.updates.push({ id, params });
					if (state.failNextSessionUpdate) {
						state.failNextSessionUpdate = false;
						throw new Error('injected sessions.update failure');
					}
					const record = sessionsById.get(id);
					if (record && params.metadata) record.metadata = { ...params.metadata };
					return { id, metadata: params.metadata };
				}
			}
		}
	};

	return { stripe, state };
}

const CONSENT = {
	tos_version: '2026-10-05',
	privacy_version: '2026-09-30',
	consent_ip: '203.0.113.7',
	consent_ua: 'FakeBrowser/1.0',
	consent_at: '2026-11-14T12:00:00.000Z'
};

function args(overrides = {}) {
	return {
		email: 'buyer@example.com',
		planKey: 'studio',
		priceId: 'price_fake_studio',
		refCode: '',
		couponId: undefined,
		origin: 'https://miseportal.example',
		attemptId: 'attempt-0001',
		consent: CONSENT,
		...overrides
	};
}

describe('createSignupCheckout idempotency', () => {
	it('a. concurrent duplicates with one attemptId create one customer and one session', async () => {
		const { stripe, state } = makeFakeStripe();
		const [s1, s2] = await Promise.all([
			createSignupCheckout({ stripe, ...args() }),
			createSignupCheckout({ stripe, ...args() })
		]);
		assert.equal(state.customerCreates, 1);
		assert.equal(state.sessionCreates, 1);
		assert.equal(s1.id, s2.id);
		assert.equal(s1.url, s2.url);
	});

	it('b. sequential retry with the same attemptId creates nothing new', async () => {
		const { stripe, state } = makeFakeStripe();
		const s1 = await createSignupCheckout({ stripe, ...args() });
		const s2 = await createSignupCheckout({ stripe, ...args() });
		assert.equal(state.customerCreates, 1);
		assert.equal(state.sessionCreates, 1);
		assert.equal(s1.id, s2.id);
	});

	it('c. partial failure then retry reuses the customer and creates the session once', async () => {
		const { stripe, state } = makeFakeStripe();
		state.failNextSessionCreate = true;
		await assert.rejects(() => createSignupCheckout({ stripe, ...args() }), /injected sessions\.create failure/);
		assert.equal(state.customerCreates, 1);
		assert.equal(state.sessionCreates, 0);

		const session = await createSignupCheckout({ stripe, ...args() });
		assert.equal(state.customerCreates, 1, 'retry must not create a second customer');
		assert.equal(state.sessionCreates, 1);
		assert.equal(session.customer, 'cus_fake_1');
	});

	it('d. a legitimate later attempt (new attemptId) creates a second session', async () => {
		const { stripe, state } = makeFakeStripe();
		const s1 = await createSignupCheckout({ stripe, ...args() });
		const s2 = await createSignupCheckout({ stripe, ...args({ attemptId: 'attempt-0002' }) });
		assert.equal(state.sessionCreates, 2);
		assert.notEqual(s1.id, s2.id);
	});

	it('e. consent fields are written via sessions.update and absent from create-time metadata', async () => {
		const { stripe, state } = makeFakeStripe();
		const session = await createSignupCheckout({ stripe, ...args() });

		const created = state.lastSessionParams;
		assert.ok(created, 'session create params recorded');
		assert.equal(created.metadata.consent_at, undefined);
		assert.equal(created.metadata.consent_ip, undefined);
		assert.equal(created.metadata.consent_ua, undefined);
		assert.equal(created.metadata.tos_version, CONSENT.tos_version);
		assert.equal(created.metadata.privacy_version, CONSENT.privacy_version);

		assert.equal(state.updates.length, 1);
		assert.equal(state.updates[0].id, session.id);
		assert.equal(state.updates[0].params.metadata.consent_at, CONSENT.consent_at);
		assert.equal(state.updates[0].params.metadata.consent_ip, CONSENT.consent_ip);
		assert.equal(state.updates[0].params.metadata.consent_ua, CONSENT.consent_ua);
		// The update carries the full metadata set, not just the consent fields.
		assert.equal(state.updates[0].params.metadata.plan, 'studio');
		assert.equal(state.updates[0].params.metadata.email, 'buyer@example.com');
	});

	it('f. referral discount applies only with refCode + couponId; trial stays 7 days', async () => {
		const referred = makeFakeStripe();
		await createSignupCheckout({
			stripe: referred.stripe,
			...args({ refCode: 'PARTNER1', couponId: 'coupon_fake_20' })
		});
		assert.deepEqual(referred.state.lastSessionParams.discounts, [{ coupon: 'coupon_fake_20' }]);
		assert.equal(referred.state.lastSessionParams.metadata.ref_code, 'PARTNER1');
		assert.equal(referred.state.lastSessionParams.subscription_data.metadata.ref_code, 'PARTNER1');
		assert.equal(referred.state.lastSessionParams.subscription_data.trial_period_days, 7);

		const plain = makeFakeStripe();
		await createSignupCheckout({ stripe: plain.stripe, ...args() });
		assert.equal('discounts' in plain.state.lastSessionParams, false);
		assert.equal(plain.state.lastSessionParams.subscription_data.trial_period_days, 7);
		assert.equal(plain.state.lastSessionParams.success_url, 'https://miseportal.example/dashboard?welcome=agency');
		assert.equal(plain.state.lastSessionParams.cancel_url, 'https://miseportal.example/signup?plan=studio');
		assert.equal(plain.state.lastSessionParams.mode, 'subscription');
		assert.equal(plain.state.lastSessionParams.payment_method_collection, 'always');
	});

	it('g. plan change under the same attemptId creates a new session for the new plan', async () => {
		const { stripe, state } = makeFakeStripe();
		const s1 = await createSignupCheckout({ stripe, ...args() });
		const s2 = await createSignupCheckout({
			stripe,
			...args({ planKey: 'solo', priceId: 'price_fake_solo' })
		});
		// Customer identity is attempt+email only: a plan change reuses the
		// SAME customer — no second customers.create, identical customer id.
		assert.equal(state.customerCreates, 1);
		assert.equal(s2.customer, s1.customer);
		// Checkout-attempt identity includes the plan: a new session is made.
		assert.equal(state.sessionCreates, 2);
		assert.notEqual(s2.id, s1.id, 'the stale session must not be replayed');
		assert.equal(state.lastSessionParams.line_items[0].price, 'price_fake_solo');
		assert.equal(state.lastSessionParams.metadata.plan, 'solo');
	});

	it('h. email change under the same attemptId creates a new customer and session', async () => {
		const { stripe, state } = makeFakeStripe();
		const s1 = await createSignupCheckout({ stripe, ...args() });
		const s2 = await createSignupCheckout({ stripe, ...args({ email: 'corrected@example.com' }) });
		assert.equal(state.customerCreates, 2);
		assert.equal(state.lastCustomerParams.email, 'corrected@example.com');
		assert.equal(state.sessionCreates, 2);
		assert.notEqual(s2.id, s1.id);
		assert.equal(s2.customer, 'cus_fake_2');
		assert.notEqual(s2.customer, s1.customer, 'a changed email is a changed customer identity');
	});

	it('i. sessions.update failure fails the attempt; retry replays the create and lands consent', async () => {
		const { stripe, state } = makeFakeStripe();
		state.failNextSessionUpdate = true;
		await assert.rejects(() => createSignupCheckout({ stripe, ...args() }), /injected sessions\.update failure/);
		assert.equal(state.sessionCreates, 1, 'the session was created before the update failed');

		const session = await createSignupCheckout({ stripe, ...args() });
		assert.equal(state.sessionCreates, 1, 'retry must replay the create, not create a second session');
		assert.equal(state.customerCreates, 1);
		assert.equal(session.id, 'cs_fake_1');
		assert.equal(state.updates.length, 2, 'update attempted on both calls');
		const finalUpdate = state.updates[state.updates.length - 1];
		assert.equal(finalUpdate.id, session.id);
		assert.equal(finalUpdate.params.metadata.consent_at, CONSENT.consent_at);
		assert.equal(finalUpdate.params.metadata.consent_ip, CONSENT.consent_ip);
		assert.equal(finalUpdate.params.metadata.consent_ua, CONSENT.consent_ua);
	});

	it('j. different attemptIds are fully independent, even with identical email + plan', async () => {
		const { stripe, state } = makeFakeStripe();
		const s1 = await createSignupCheckout({ stripe, ...args({ attemptId: 'attempt-0001' }) });
		const s2 = await createSignupCheckout({ stripe, ...args({ attemptId: 'attempt-0002' }) });
		assert.equal(state.customerCreates, 2);
		assert.equal(state.sessionCreates, 2);
		assert.notEqual(s1.id, s2.id);
		assert.notEqual(s1.customer, s2.customer);
	});

	it('k. retry after consent landed: update is not repeated and the first consent_at stands', async () => {
		const { stripe, state } = makeFakeStripe();
		const s1 = await createSignupCheckout({ stripe, ...args() });
		assert.equal(state.updates.length, 1, 'first attempt writes consent exactly once');

		// The retry happens later, so its per-request consent values differ.
		const retryConsent = {
			...CONSENT,
			consent_ip: '198.51.100.9',
			consent_at: '2026-11-14T12:05:00.000Z'
		};
		const s2 = await createSignupCheckout({ stripe, ...args({ consent: retryConsent }) });
		assert.equal(state.customerCreates, 1);
		assert.equal(state.sessionCreates, 1, 'create replayed, not re-executed');
		assert.equal(s2.id, s1.id);
		assert.equal(state.updates.length, 1, 'update must not run again once consent is on the session');

		// The stored consent evidence is still the FIRST attempt's.
		const current = await stripe.checkout.sessions.retrieve(s1.id);
		assert.equal(current.metadata.consent_at, CONSENT.consent_at);
		assert.equal(current.metadata.consent_ip, CONSENT.consent_ip);
		assert.equal(current.metadata.consent_ua, CONSENT.consent_ua);
	});

	it('l. first update throws: retry retrieves, finds no consent, and lands the update', async () => {
		const { stripe, state } = makeFakeStripe();
		state.failNextSessionUpdate = true;
		await assert.rejects(() => createSignupCheckout({ stripe, ...args() }), /injected sessions\.update failure/);
		assert.equal(state.updates.length, 1, 'the failed update call still counts as a call');

		const session = await createSignupCheckout({ stripe, ...args() });
		assert.equal(state.customerCreates, 1);
		assert.equal(state.sessionCreates, 1, 'create replayed on the retry');
		assert.equal(state.updates.length, 2, 'update re-attempted because consent was still missing');

		const current = await stripe.checkout.sessions.retrieve(session.id);
		assert.equal(current.metadata.consent_at, CONSENT.consent_at);
		assert.equal(current.metadata.consent_ip, CONSENT.consent_ip);
	});

});
