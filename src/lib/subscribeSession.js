// Subscribe Checkout Session creation (Premium V2 B3).
//
// Extracted from the settings subscribe action so the idempotency
// contract is testable with an injected Stripe double, the same seam
// invoices.js uses. The contract: the idempotency key is deterministic
// per (user, price) — `subscribe-<userId>-<priceId>`, the house shape
// (<action>-<entityId>-<intentFingerprint>). A repeat submit inside
// Stripe's idempotency window therefore replays the SAME Checkout
// Session instead of minting an orphan, and a different plan is a
// different intent (different key, different session).

/**
 * @param {string} userId
 * @param {string} priceId
 * @returns {string}
 */
export function subscribeIdempotencyKey(userId, priceId) {
	return `subscribe-${userId}-${priceId}`;
}

/**
 * @param {any} stripe
 * @param {{ customerId: string, userId: string, email: string, planKey: string, priceId: string, origin: string }} args
 * @returns {Promise<any>} the Checkout Session (the action redirects to its url)
 */
export async function createSubscribeCheckoutSession(stripe, { customerId, userId, email, planKey, priceId, origin }) {
	return stripe.checkout.sessions.create(
		{
			customer: customerId,
			mode: 'subscription',
			ui_mode: 'hosted_page',
			billing_address_collection: 'auto',
			phone_number_collection: { enabled: false },
			automatic_tax: { enabled: false },
			allow_promotion_codes: true,
			payment_method_collection: 'always',
			submit_type: 'auto',
			integration_identifier: 'hosted_web_0001',
			origin_context: 'web',
			line_items: [{ price: priceId, quantity: 1 }],
			success_url: `${origin}/settings?success=true`,
			cancel_url: `${origin}/settings?canceled=true`,
			metadata: { plan: planKey, email },
			subscription_data: { metadata: { plan: planKey, email } }
		},
		{ idempotencyKey: subscribeIdempotencyKey(userId, priceId) }
	);
}
