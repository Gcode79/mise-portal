// First-session issuance after a bound paid signup (Premium V2 B5 —
// ONBOARDING.md §3: the 5→4 step merge).
//
// The paid signup's Checkout Session is BOUND: the account's user id
// was stamped into the session metadata server-side at creation
// ($lib/entitlement.js), and the webhook applies the entitlement to
// exactly that account. This module is the decision half of the
// post-checkout exchange (routes/auth/first-session): given the
// Stripe-retrieved session and the bound account's records, decide
// whether a first session may be issued. The endpoint performs the
// issuance through the same magic-link machinery /login uses, landing
// via /auth/callback.
//
// Security contract (every leg must hold, evaluated in order):
//   1. binding    — the session carries metadata.user_id (stamped
//                   server-side; never form data, never a URL param).
//   2. mode       — the session's stamped environment matches this
//                   environment's declared Stripe mode (the crossover
//                   control the entitlement path also enforces).
//   3. complete   — the session actually completed as a subscription
//                   checkout (backend evidence from Stripe, not the
//                   return URL's say-so).
//   4. fresh      — the session was created inside the issuance
//                   window (short-lived: FIRST_SESSION_WINDOW_SECONDS).
//   5. single-use — the session has not already been stamped
//                   first_session_issued_at by an earlier exchange.
//   6. account    — the bound users row exists.
//   7. customer   — the row's webhook-written stripe_customer_id is
//                   THIS session's customer (the entitlement anchor:
//                   the session is issued solely for the account the
//                   webhook bound — if the webhook hasn't landed, the
//                   row carries no customer yet and the exchange
//                   fails closed to the normal sign-in path).
//   8. first      — the account has not signed in since the checkout
//                   was created (a later sign-in means the ordinary
//                   ceremony already happened; issuance is pointless
//                   and refused).
//
// Any refusal is a reason string; the endpoint maps every refusal to
// the same graceful fallback (sign in at /login, landing on the
// dashboard), so a refusal never dead-ends the buyer.

/** Issuance window: one hour from Checkout Session creation. */
export const FIRST_SESSION_WINDOW_SECONDS = 3600;

/**
 * @param {{
 *   session: {
 *     mode?: string,
 *     status?: string | null,
 *     created?: number,
 *     customer?: string | { id?: string } | null,
 *     metadata?: Record<string, string> | null
 *   },
 *   userRow: { id: string, email?: string | null, stripe_customer_id?: string | null } | null,
 *   authUser: { last_sign_in_at?: string | null } | null,
 *   declaredMode: string | null,
 *   nowSeconds: number
 * }} args
 * @returns {{ ok: true, userId: string } | { ok: false, reason: string }}
 */
export function evaluateFirstSessionExchange({ session, userRow, authUser, declaredMode, nowSeconds }) {
	const metadata = session?.metadata ?? {};

	// 1. Binding.
	const userId = metadata.user_id;
	if (!userId) return { ok: false, reason: 'no_binding' };

	// 2. Mode crossover.
	if (!declaredMode || metadata.environment !== declaredMode) {
		return { ok: false, reason: 'mode_mismatch' };
	}

	// 3. Completion (Stripe's record, retrieved server-side).
	if (session.mode !== 'subscription' || session.status !== 'complete') {
		return { ok: false, reason: 'not_complete' };
	}

	// 4. Freshness.
	const created = session.created ?? 0;
	if (!created || nowSeconds - created > FIRST_SESSION_WINDOW_SECONDS || created > nowSeconds + 300) {
		return { ok: false, reason: 'stale' };
	}

	// 5. Single-use.
	if (metadata.first_session_issued_at) return { ok: false, reason: 'already_issued' };

	// 6. Account exists (the row the binding names).
	if (!userRow || userRow.id !== userId) return { ok: false, reason: 'account_missing' };

	// 7. Customer anchor (webhook-written binding).
	const sessionCustomer = typeof session.customer === 'string' ? session.customer : session.customer?.id;
	if (!sessionCustomer || !userRow.stripe_customer_id || userRow.stripe_customer_id !== sessionCustomer) {
		return { ok: false, reason: 'customer_mismatch' };
	}

	// 8. First-login only: no sign-in since the checkout was created.
	const lastSignIn = authUser?.last_sign_in_at ? Date.parse(authUser.last_sign_in_at) / 1000 : null;
	if (lastSignIn !== null && lastSignIn > created) return { ok: false, reason: 'already_signed_in' };

	return { ok: true, userId };
}
