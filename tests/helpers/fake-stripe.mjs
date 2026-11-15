// tests/helpers/fake-stripe.mjs
//
// Test double for the `stripe` PACKAGE (default-export class), for tests
// that execute server actions which construct `new Stripe(key)` directly
// (e.g. src/routes/signup/+page.server.js). The shared harness hooks only
// substitute $lib specifiers, so the bare 'stripe' specifier is redirected
// here by tests/helpers/stripe-alias-hooks.mjs, registered on demand by
// the test file before it imports the module under test.
//
// Every instance shares one module-level backend, so a test can inspect
// all calls an action made however many clients it constructed.
// Idempotency + session semantics mirror the unit fake in
// tests/signup-checkout-idempotency.test.mjs:
//  - same key + same params  -> the original response is replayed;
//  - same key + other params  -> idempotency_error;
//  - a failed create stores nothing, so a retry re-executes;
//  - an idempotent create replay returns the ORIGINAL create-time
//    response (metadata without consent), while sessions.retrieve
//    returns the session's CURRENT stored metadata;
//  - sessions.update runs through the same idempotency layer: same key
//    + same params replays the stored response without re-applying,
//    same key + other params throws idempotency_error, and a failed
//    update stores nothing so a retry re-executes.

const store = new Map(); // idempotencyKey -> { paramsHash, promise }
const sessionsById = new Map(); // session id -> stored session record

export const fakeStripeState = {
	customerCreates: 0,
	sessionCreates: 0,
	updates: [],
	failNextSessionCreate: false,
	failNextSessionUpdate: false,
	lastCustomerParams: null,
	lastSessionParams: null
};

export function resetFakeStripe() {
	store.clear();
	sessionsById.clear();
	fakeStripeState.customerCreates = 0;
	fakeStripeState.sessionCreates = 0;
	fakeStripeState.updates = [];
	fakeStripeState.failNextSessionCreate = false;
	fakeStripeState.failNextSessionUpdate = false;
	fakeStripeState.lastCustomerParams = null;
	fakeStripeState.lastSessionParams = null;
}

const hash = (v) => JSON.stringify(v);

async function idempotent(kind, params, options, execute) {
	const key = options?.idempotencyKey;
	if (!key) return execute();
	const existing = store.get(key);
	if (existing) {
		if (existing.paramsHash !== hash(params)) {
			const err = new Error(
				`Keys for idempotent requests can only be used with the same parameters they were first used with. (${kind})`
			);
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

export default class FakeStripe {
	/** @param {string} _apiKey accepted and ignored, like a test key. */
	constructor(_apiKey) {
		this.customers = {
			create: (params, options) =>
				idempotent('customers.create', params, options, async () => {
					fakeStripeState.customerCreates += 1;
					fakeStripeState.lastCustomerParams = params;
					return { id: `cus_fake_${fakeStripeState.customerCreates}`, email: params.email };
				})
		};
		this.checkout = {
			sessions: {
				create: (params, options) =>
					idempotent('checkout.sessions.create', params, options, async () => {
						if (fakeStripeState.failNextSessionCreate) {
							fakeStripeState.failNextSessionCreate = false;
							throw new Error('injected sessions.create failure');
						}
						fakeStripeState.sessionCreates += 1;
						fakeStripeState.lastSessionParams = params;
						const record = {
							id: `cs_fake_${fakeStripeState.sessionCreates}`,
							url: `https://checkout.stripe.test/pay/cs_fake_${fakeStripeState.sessionCreates}`,
							customer: params.customer,
							metadata: { ...params.metadata }
						};
						sessionsById.set(record.id, record);
						return { ...record, metadata: { ...record.metadata } };
					}),
				retrieve: async (id) => {
					const record = sessionsById.get(id);
					if (!record) throw new Error(`No such checkout session: ${id}`);
					return { ...record, metadata: { ...record.metadata } };
				},
				update: (id, params, options) => {
					fakeStripeState.updates.push({ id, params });
					return idempotent('checkout.sessions.update', params, options, async () => {
						if (fakeStripeState.failNextSessionUpdate) {
							fakeStripeState.failNextSessionUpdate = false;
							throw new Error('injected sessions.update failure');
						}
						const record = sessionsById.get(id);
						if (record && params.metadata) record.metadata = { ...params.metadata };
						return { id, metadata: params.metadata };
					});
				}
			}
		};
	}
}
