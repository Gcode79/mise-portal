// GET /api/billing/subscription-status
// Lightweight poll target for the settings subscribe return flow
// (Premium V2, PendingConfirm). Answers from the caller's OWN users
// row — the subscription_status the Stripe webhook maintains — never
// from anything the return URL claimed. Confirmed means the backend
// state actually flipped to a live subscription (active or trialing).
import { json, error } from '@sveltejs/kit';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ locals }) => {
	if (!locals.user) throw error(401, 'Not signed in.');

	const { data, error: qerr } = await locals.supabase
		.from('users')
		.select('subscription_status')
		.eq('id', locals.user.id)
		.maybeSingle();
	if (qerr) throw error(500, 'Status check failed.');

	const status = data?.subscription_status ?? 'none';
	return json({ confirmed: status === 'active' || status === 'trialing', status });
};
