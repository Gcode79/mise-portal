// GET /auth/first-session?session_id={CHECKOUT_SESSION_ID}
//
// Post-checkout first-session issuance (Premium V2 B5 — ONBOARDING.md
// §3, the 5→4 step merge). The paid signup's success_url lands here
// instead of /dashboard: the Stripe-retrieved session is evaluated
// against the entitlement binding by $lib/firstSession.js, and only a
// fully-bound, complete, fresh, unused session for the webhook-bound
// account earns a first session — issued through the same magic-link
// machinery /login uses (admin generateLink → the link's own verify
// hop → /auth/callback exchange → /dashboard?welcome=agency).
//
// EVERY refusal lands in the same place: /login?next=/dashboard —
// the ordinary sign-in ceremony, after which the dashboard load
// applies the grant as it always has. A refusal never dead-ends the
// buyer, and this route never creates accounts, grants, or Stripe
// objects. While PAID_SIGNUP_CONTAINED stands, no bound signup
// sessions exist at all and this route is inert by construction.
import { redirect } from '@sveltejs/kit';
import { getStripe, declaredStripeMode } from '$lib/stripeMode.js';
import { serverEnv } from '$lib/serverEnv.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { evaluateFirstSessionExchange } from '$lib/firstSession.js';

const FALLBACK = '/login?next=%2Fdashboard';

export const GET = async ({ url }) => {
	const sessionId = url.searchParams.get('session_id');
	if (!sessionId || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
		throw redirect(303, FALLBACK);
	}

	const { env } = serverEnv();
	const admin = getAdminClient();

	// The session is retrieved from Stripe server-side: the URL
	// carries only its id, and every fact below comes from Stripe's
	// record — never from return parameters.
	let session;
	try {
		session = await getStripe().checkout.sessions.retrieve(sessionId);
	} catch (e) {
		console.error('first-session: session retrieve failed:', /** @type {any} */ (e)?.message);
		throw redirect(303, FALLBACK);
	}

	const userId = session.metadata?.user_id;
	/** @type {{ id: string, email?: string | null, stripe_customer_id?: string | null } | null} */
	let userRow = null;
	/** @type {{ last_sign_in_at?: string | null } | null} */
	let authUser = null;
	if (userId) {
		const { data } = await admin
			.from('users')
			.select('id, email, stripe_customer_id')
			.eq('id', userId)
			.maybeSingle();
		userRow = data ?? null;
		const { data: authData } = await admin.auth.admin.getUserById(userId);
		authUser = authData?.user ?? null;
	}

	const verdict = evaluateFirstSessionExchange({
		session,
		userRow,
		authUser,
		declaredMode: declaredStripeMode(env),
		nowSeconds: Math.floor(Date.now() / 1000)
	});
	if (!verdict.ok) {
		console.log(`first-session: refused (${verdict.reason}) for session ${session.id}`);
		throw redirect(303, FALLBACK);
	}

	// Single-use stamp BEFORE issuance: if the stamp write fails, fail
	// closed (the buyer takes the ordinary path) rather than issue an
	// unstamped, replayable exchange.
	try {
		await getStripe().checkout.sessions.update(session.id, {
			metadata: { first_session_issued_at: new Date().toISOString() }
		});
	} catch (e) {
		console.error('first-session: single-use stamp failed:', /** @type {any} */ (e)?.message);
		throw redirect(303, FALLBACK);
	}

	// Issue through the login page's own machinery: a magic link for
	// the bound account's email, returning through /auth/callback with
	// the dashboard (and its welcome state) as the destination.
	const email = userRow?.email;
	if (!email) throw redirect(303, FALLBACK);
	const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
		type: 'magiclink',
		email,
		options: { redirectTo: `${url.origin}/auth/callback?next=${encodeURIComponent('/dashboard?welcome=agency')}` }
	});
	const actionLink = linkData?.properties?.action_link;
	if (linkError || !actionLink) {
		console.error('first-session: generateLink failed:', linkError?.message);
		throw redirect(303, FALLBACK);
	}
	throw redirect(303, actionLink);
};
