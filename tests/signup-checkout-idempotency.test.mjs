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
//     the first submission's consent trio stands, even though the retry
//     is a new submission carrying its own fresh consent_at stamp;
//  l. when the first attempt's update throws, the retry finds no consent
//     on the session (via retrieve) and lands the update then;
//  m. FORCED INTERLEAVE: two concurrent submissions of one attempt, both
//     passing the retrieve check before either updates — the update's
//     attempt-derived idempotency key lets exactly one writer's complete
//     consent tuple land; the loser adopts it. Run in both write orders.
//  n. EMPTY ADOPTION READ: the loser's post-conflict retrieve returns the
//     session BEFORE the winner's update lands (no consent_at) — the
//     helper rethrows the idempotency_error rather than adopting a
//     missing record; once the winner's write completes, a retry of the
//     losing submission replays the creates, attempts no further update,
//     and the winner's complete tuple stands.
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
// (consent present once an update has landed). sessions.update goes
// through the same idempotency layer (same key + same params -> stored
// response replayed without re-applying; same key + other params ->
// idempotency_error; a failed update stores nothing, so a retry
// re-executes). state.updates records one entry per update CALL
// (including failed and rejected ones); state.updatesApplied counts only
// the updates that actually mutated the stored record. retrieve/update
// can be gated on test-controlled deferreds (state.holdRetrieves /
// state.holdUpdates + the resolver queues) to force exact interleavings
// of concurrent calls.
// ---------------------------------------------------------------------------
function makeFakeStripe() {
	const store = new Map(); // idempotencyKey -> { paramsHash, promise }
	const sessionsById = new Map(); // session id -> stored session record
	const state = {
		customerCreates: 0,
		sessionCreates: 0,
		updates: [],
		updatesApplied: 0,
		failNextSessionCreate: false,
		failNextSessionUpdate: false,
		lastCustomerParams: null,
		lastSessionParams: null,
		holdRetrieves: false,
		holdUpdates: false,
		retrieveResolvers: [],
		updateResolvers: []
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
					if (state.holdRetrieves) {
						await new Promise((resolve) => state.retrieveResolvers.push(resolve));
					}
					const record = sessionsById.get(id);
					if (!record) throw new Error(`No such checkout session: ${id}`);
					return { ...record, metadata: { ...record.metadata } };
				},
				update: (id, params, options) => {
					state.updates.push({ id, params, options });
					return idempotent('checkout.sessions.update', params, options, async () => {
						if (state.failNextSessionUpdate) {
							state.failNextSessionUpdate = false;
							throw new Error('injected sessions.update failure');
						}
						if (state.holdUpdates) {
							await new Promise((resolve) => state.updateResolvers.push(resolve));
						}
						const record = sessionsById.get(id);
						if (record && params.metadata) record.metadata = { ...params.metadata };
						state.updatesApplied += 1;
						return { id, metadata: params.metadata };
					});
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
		attemptIssuedAt: '2026-11-14T11:59:00.000Z',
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
		// Issuance is create metadata (deterministic per attempt) — and is
		// NOT a consent field.
		assert.equal(created.metadata.attempt_issued_at, '2026-11-14T11:59:00.000Z');

		assert.equal(state.updates.length, 1);
		assert.equal(state.updates[0].id, session.id);
		assert.equal(
			state.updates[0].options?.idempotencyKey,
			'mise_signup_attempt-0001_cs_fake_1_consent',
			'the consent update carries the attempt+session-derived idempotency key'
		);
		assert.equal(state.updates[0].params.metadata.attempt_issued_at, '2026-11-14T11:59:00.000Z');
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
		// The NEW session gets its own consent write (its update key is
		// scoped to it): the correction must not die on a key collision
		// with the abandoned session's write.
		const corrected = await stripe.checkout.sessions.retrieve(s2.id);
		assert.equal(corrected.metadata.consent_at, CONSENT.consent_at);
		assert.equal(corrected.metadata.plan, 'solo');
		assert.equal(state.updatesApplied, 2, 'one consent write per session');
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
		// Same session-scoping as (g): the corrected session receives its
		// own consent write.
		const corrected = await stripe.checkout.sessions.retrieve(s2.id);
		assert.equal(corrected.metadata.consent_at, CONSENT.consent_at);
		assert.equal(corrected.metadata.email, 'corrected@example.com');
		assert.equal(state.updatesApplied, 2, 'one consent write per session');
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

	it('k. retry after consent landed: update is not repeated and the first consent trio stands', async () => {
		const { stripe, state } = makeFakeStripe();
		const s1 = await createSignupCheckout({ stripe, ...args() });
		assert.equal(state.updates.length, 1, 'first attempt writes consent exactly once');

		// The retry is a NEW submission of the same attempt: it carries its
		// own fresh consent_at server stamp and its own ip, but the same
		// attemptId + attemptIssuedAt.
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

		// The stored consent evidence is still the FIRST submission's, and
		// the immutable issuance stamp is untouched.
		const current = await stripe.checkout.sessions.retrieve(s1.id);
		assert.equal(current.metadata.consent_at, CONSENT.consent_at);
		assert.equal(current.metadata.consent_ip, CONSENT.consent_ip);
		assert.equal(current.metadata.consent_ua, CONSENT.consent_ua);
		assert.equal(current.metadata.attempt_issued_at, '2026-11-14T11:59:00.000Z');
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

	it('m. forced interleave: concurrent consent writes land exactly one complete tuple (both write orders)', async () => {
		// Poll a condition across macrotask turns while the gated fake has
		// calls parked; everything in the fake settles in microtasks, so a
		// bounded setImmediate loop is deterministic here.
		const until = async (cond, label) => {
			for (let i = 0; i < 10000; i++) {
				if (cond()) return;
				await new Promise((r) => setImmediate(r));
			}
			throw new Error(`interleave: timed out waiting for ${label}`);
		};

		// Two submissions of the SAME attempt (same attemptId +
		// attemptIssuedAt) with DIFFERENT acceptance tuples — each is a
		// genuine submission with its own server stamp / ip / ua.
		const tupleA = { ...CONSENT, consent_at: '2026-11-14T12:00:01.000Z', consent_ip: '203.0.113.7', consent_ua: 'Browser/A' };
		const tupleB = { ...CONSENT, consent_at: '2026-11-14T12:00:02.000Z', consent_ip: '198.51.100.9', consent_ua: 'Browser/B' };

		async function runInterleave(winner) {
			const { stripe, state } = makeFakeStripe();
			state.holdRetrieves = true;
			state.holdUpdates = true;
			const pA = createSignupCheckout({ stripe, ...args({ consent: tupleA }) });
			const pB = createSignupCheckout({ stripe, ...args({ consent: tupleB }) });

			// Both submissions create/replay the one session, then park in
			// the retrieve-preserve check — in invocation order [A, B].
			await until(() => state.retrieveResolvers.length === 2, 'both pre-check retrieves parked');
			const winnerIdx = winner === 'A' ? 0 : 1;
			const loserIdx = 1 - winnerIdx;

			// The winner's retrieve returns first: no consent yet, so it
			// proceeds to the update and parks inside it — its attempt
			// idempotency key is now claimed at the fake's Stripe layer.
			state.retrieveResolvers[winnerIdx]();
			await until(() => state.updateResolvers.length === 1, 'winner parked in update');

			// The loser's retrieve returns: STILL no consent (the winner
			// has not applied), so it also calls update — loses with an
			// idempotency_error, catches it in the lib, and parks in its
			// adoption retrieve.
			state.retrieveResolvers[loserIdx]();
			await until(() => state.retrieveResolvers.length === 3, 'loser parked in adoption retrieve');

			// The winner's write lands — exactly one applied update.
			state.updateResolvers[0]();
			await until(() => state.updatesApplied === 1, 'winner update applied');

			// The loser's adoption retrieve now sees the winner's
			// consent_at, so the loser accepts the winner's record.
			state.retrieveResolvers[2]();
			const [sA, sB] = await Promise.all([pA, pB]);

			state.holdRetrieves = false;
			state.holdUpdates = false;
			const final = await stripe.checkout.sessions.retrieve(sA.id);
			return { state, sA, sB, final, winnerTuple: winner === 'A' ? tupleA : tupleB };
		}

		for (const winner of ['A', 'B']) {
			const { state, sA, sB, final, winnerTuple } = await runInterleave(winner);
			const tag = `winner ${winner}`;
			assert.equal(state.customerCreates, 1, `${tag}: exactly one customer`);
			assert.equal(state.sessionCreates, 1, `${tag}: exactly one session`);
			assert.equal(sA.id, sB.id, `${tag}: both calls resolve to the same session`);
			assert.equal(state.updates.length, 2, `${tag}: both submissions attempted the consent update`);
			assert.equal(state.updatesApplied, 1, `${tag}: exactly one consent update applied (the loser adopted)`);
			// Immutable per-attempt fields, exactly as issued.
			assert.equal(final.metadata.attempt_issued_at, '2026-11-14T11:59:00.000Z', `${tag}: attempt_issued_at`);
			assert.equal(final.metadata.tos_version, CONSENT.tos_version, `${tag}: tos_version`);
			assert.equal(final.metadata.privacy_version, CONSENT.privacy_version, `${tag}: privacy_version`);
			assert.equal(final.metadata.plan, 'studio', `${tag}: plan`);
			assert.equal(final.metadata.email, 'buyer@example.com', `${tag}: email`);
			// The acceptance trio is EXACTLY the winning (first-released)
			// writer's complete tuple — no mixed fields, no third value.
			assert.equal(final.metadata.consent_at, winnerTuple.consent_at, `${tag}: consent_at is the winner's`);
			assert.equal(final.metadata.consent_ip, winnerTuple.consent_ip, `${tag}: consent_ip is the winner's`);
			assert.equal(final.metadata.consent_ua, winnerTuple.consent_ua, `${tag}: consent_ua is the winner's`);
		}
	});

	it('n. empty adoption read: conflicted attempt rejects; retry after the winner lands preserves its tuple', async () => {
		// Same bounded macrotask poll as case m.
		const until = async (cond, label) => {
			for (let i = 0; i < 10000; i++) {
				if (cond()) return;
				await new Promise((r) => setImmediate(r));
			}
			throw new Error(`empty-adoption: timed out waiting for ${label}`);
		};

		// The conflict below is produced by the fake's modeled idempotency
		// layer (same key + different params -> idempotency_error, raised
		// while the winner's write is still in flight) — the test double's
		// scripted behavior, not a live Stripe observation.
		const tupleA = { ...CONSENT, consent_at: '2026-11-14T12:00:01.000Z', consent_ip: '203.0.113.7', consent_ua: 'Browser/A' };
		const tupleB = { ...CONSENT, consent_at: '2026-11-14T12:00:02.000Z', consent_ip: '198.51.100.9', consent_ua: 'Browser/B' };

		const { stripe, state } = makeFakeStripe();
		state.holdRetrieves = true;
		state.holdUpdates = true;
		const pA = createSignupCheckout({ stripe, ...args({ consent: tupleA }) });
		const pB = createSignupCheckout({ stripe, ...args({ consent: tupleB }) });
		// Observe B's settlement from the start so its rejection is handled.
		const bOutcome = pB.then(
			() => ({ ok: true, err: null }),
			(err) => ({ ok: false, err })
		);

		// Both submissions park in the pre-check retrieve, in order [A, B].
		await until(() => state.retrieveResolvers.length === 2, 'both pre-check retrieves parked');

		// Winner A: its retrieve returns (no consent yet), it proceeds to
		// the update and parks inside it — its consent key is now claimed
		// at the fake's idempotency layer, but nothing has applied.
		state.retrieveResolvers[0]();
		await until(() => state.updateResolvers.length === 1, 'winner parked in update');

		// Loser B: its retrieve returns (STILL no consent), it calls
		// update, is rejected with idempotency_error, and parks in its
		// adoption retrieve inside the lib's catch block.
		state.retrieveResolvers[1]();
		await until(() => state.retrieveResolvers.length === 3, 'loser parked in adoption retrieve');

		// THE BRANCH UNDER TEST: release B's adoption retrieve BEFORE A's
		// update lands. The session still carries no consent_at, so the
		// lib must rethrow the conflict — not adopt a missing record, and
		// not return a successful session.
		state.retrieveResolvers[2]();
		const b = await bOutcome;
		assert.equal(b.ok, false, 'the conflicted attempt rejects when the adoption read finds no consent_at');
		assert.equal(b.err?.type, 'idempotency_error', 'the original idempotency_error is rethrown');
		assert.equal(state.updatesApplied, 0, 'no consent write has applied yet');

		// The winning write now completes.
		state.updateResolvers[0]();
		const sA = await pA;
		assert.equal(state.updatesApplied, 1, 'the winner update applies exactly once');

		// Retry the losing submission with the same attempt + parameters:
		// the creates replay, the pre-check retrieve finds the winner's
		// consent already on the session, and no further update is tried.
		state.holdRetrieves = false;
		state.holdUpdates = false;
		const sRetry = await createSignupCheckout({ stripe, ...args({ consent: tupleB }) });
		assert.equal(sRetry.id, sA.id, 'the retry resolves to the same session');
		assert.equal(state.customerCreates, 1, 'no additional customer');
		assert.equal(state.sessionCreates, 1, 'no additional session');
		assert.equal(state.updates.length, 2, 'no further consent update attempted (winner + loser only)');
		assert.equal(state.updatesApplied, 1, 'no second applied consent write');

		// The winner's complete tuple stands, with the attempt constants.
		const final = await stripe.checkout.sessions.retrieve(sA.id);
		assert.equal(final.metadata.consent_at, tupleA.consent_at, "consent_at is the winner's");
		assert.equal(final.metadata.consent_ip, tupleA.consent_ip, "consent_ip is the winner's");
		assert.equal(final.metadata.consent_ua, tupleA.consent_ua, "consent_ua is the winner's");
		assert.equal(final.metadata.attempt_issued_at, '2026-11-14T11:59:00.000Z', 'attempt_issued_at unchanged');
		assert.equal(final.metadata.tos_version, CONSENT.tos_version, 'tos_version unchanged');
		assert.equal(final.metadata.privacy_version, CONSENT.privacy_version, 'privacy_version unchanged');
	});

});
