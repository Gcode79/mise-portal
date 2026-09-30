// src/lib/stripeWebhook.js
//
// Shared helpers for the Stripe webhook routes (platform + Connect).
// No Stripe calls here — just Supabase bookkeeping primitives.

/**
 * Claim a Stripe event id in processed_stripe_events.
 *
 * At-most-once marker for NON-transactional work (cosmetic activities,
 * abandonment records). The money loop itself claims transactionally inside
 * its RPCs — this helper must NOT be used ahead of an RPC call for the same
 * event, or the RPC would see the claim and no-op.
 *
 * @param {any} admin service-role Supabase client
 * @param {{ id: string, type: string }} event verified Stripe event
 * @returns {Promise<boolean>} true when this delivery claimed the event (first seen), false on duplicate delivery
 */
export async function claimStripeEvent(admin, event) {
	const { error } = await admin
		.from('processed_stripe_events')
		.insert({ event_id: event.id, type: event.type });
	if (error) {
		// 23505 = unique violation: another delivery already claimed it.
		if (error.code === '23505') return false;
		throw error;
	}
	return true;
}
