// GET /api/stripe/publishable-key
// Returns the Stripe publishable key for client-side Stripe.js flows
// (e.g. saving a card on /settings/client).
//
// The publishable key is public by design — it identifies the Stripe
// account but cannot create charges. No auth required.
import { json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';

/** @type {import('./$types').RequestHandler} */
export const GET = async () => {
	const { env } = serverEnv();
	const key = env.STRIPE_PUBLISHABLE_KEY;
	if (!key) {
		return json({ key: null }, { status: 503 });
	}
	return json({ key });
};
