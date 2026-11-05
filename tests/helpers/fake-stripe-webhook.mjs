// tests/helpers/fake-stripe-webhook.mjs
//
// Test double for the `stripe` module, used ONLY by
// tests/webhook-money-paths.test.mjs through its own module hooks.
// The Connect webhook handler constructs `new Stripe(...)` directly
// and verifies signatures with constructEventAsync; this double
// treats the request body as the already-verified event JSON (the
// signature path itself is covered by the SDK in production and is
// not what the money-path tests exercise) and serves
// paymentIntents/charges retrieves from a registry the test seeds
// on globalThis.__fakeStripe.

export class StripeSignatureVerificationError extends Error {}

export default class FakeStripe {
	constructor(_key) {
		this.webhooks = {
			constructEventAsync: async (body) => JSON.parse(body)
		};
		this.paymentIntents = {
			retrieve: async (id) => {
				const pi = globalThis.__fakeStripe?.pis?.[id];
				if (!pi) throw new Error(`fake stripe: no such payment_intent ${id}`);
				return pi;
			}
		};
		this.charges = {
			retrieve: async (id) => {
				const ch = globalThis.__fakeStripe?.charges?.[id];
				if (!ch) throw new Error(`fake stripe: no such charge ${id}`);
				return ch;
			}
		};
	}
	static errors = { StripeSignatureVerificationError };
}
