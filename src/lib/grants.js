import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';

// Applies pending agency grants created by the Stripe webhook.
// A brand-new agency pays on /signup before their public.users row exists
// (it is created by the handle_new_user trigger on first login), so the
// webhook parks their grant in pending_agency_grants and this applies it
// on their first authenticated page load.
//
// Subscription status is deliberately NOT stored on the grant: first login
// can lag checkout by days, and a parked status would be stale by the time
// it is applied (a trial can convert, lapse, or be cancelled in between).
// Instead the status is reconciled from Stripe at apply time, taken ONLY
// from the subscription created by the exact Checkout session this grant
// was parked from. That session is identified by exact metadata equality
// (email + plan + the consent_at string the webhook persisted from that
// same session — consent_at equality is MANDATORY: a grant carrying no
// consent_at can never associate and stays unresolved), and the session's
// `subscription` field names the exact subscription it created. Absent
// or ambiguous association leaves the grant parked, unresolved; a status
// is never guessed from an unrelated subscription or session.
// MUST run with the service-role client. Since migrations/003_rls_hardening.sql,
// `authenticated` holds column-level UPDATE on public.users for only
// (email, stripe_customer_id) — the table-level grant that 002 failed to
// override has been revoked and the column grant re-applied, so a normal
// client cannot write `role` at all. RLS alone would not be enough, since
// `own user update` only checks row identity.
/** @param {any} admin @param {{ id?: string, email?: string } | null | undefined} user @param {any} [stripe] */
export async function applyPendingGrants(admin, user, stripe = null) {
	if (!user?.id || !user?.email) return null;
	// Grants are parked with a lowercased email (see the Stripe webhook), and
	// lookup must match on the same form or a mixed-case auth email misses.
	const email = user.email.trim().toLowerCase();
	try {
		const { data: grant, error: grantError } = await admin
			.from('pending_agency_grants')
			.select('*')
			.eq('email', email)
			.single();
		if (grantError || !grant) return null;

		const { data: row } = await admin.from('users').select('role').eq('id', user.id).single();
		// Users row not created yet (handle_new_user runs on first login):
		// keep the grant so a later page load retries the promotion.
		// Deleting it here would destroy proof of payment with no promotion.
		if (!row) {
			console.warn(`applyPendingGrants: no users row for ${user.id} yet; keeping grant for retry`);
			return null;
		}
		// Never demote an admin. The grant has served its purpose — an
		// admin outranks it — so it can be cleared.
		if (row.role === 'admin') {
			await admin.from('pending_agency_grants').delete().eq('email', email);
			return null;
		}
		// Reconcile the subscription status from Stripe NOW, at apply time.
		// The webhook deliberately derives the live status when it parks the
		// grant; writing a hardcoded 'active' here would misreport every
		// trialing buyer for their whole trial window and resurrect access
		// for anyone who cancelled before their first login. If Stripe
		// cannot be read, guess nothing: keep the grant so the next page
		// load retries, exactly like a failed promotion.
		/** @type {any} */
		let updates;
		try {
			/** @type {any} */
			let stripeClient = stripe;
			if (!stripeClient) {
				// Constructed lazily, only on the promotion path, the same
				// way the webhook builds its client per request. A missing
				// key fails the reconciliation (grant kept, nothing
				// guessed), mirroring the webhook's own misconfiguration
				// guard.
				const { env } = serverEnv();
				if (!env.STRIPE_SECRET_KEY) {
					throw new Error('applyPendingGrants: STRIPE_SECRET_KEY not configured');
				}
				stripeClient = new Stripe(env.STRIPE_SECRET_KEY);
			}
			// Page through ALL of the customer's Checkout sessions: a
			// single page (limit 100) could miss the grant's session and
			// wrongly leave the grant unresolved, so follow has_more with
			// starting_after until the set is complete.
			/** @type {any[]} */
			const sessions = [];
			/** @type {string | undefined} */
			let startingAfter;
			for (;;) {
				const page = await stripeClient.checkout.sessions.list({
					customer: grant.stripe_customer_id,
					limit: 100,
					...(startingAfter ? { starting_after: startingAfter } : {})
				});
				const data = page?.data || [];
				sessions.push(...data);
				if (!page?.has_more || data.length === 0) break;
				startingAfter = data[data.length - 1].id;
			}
			// The customer id comes from the grant itself, parked by that
			// purchase's webhook. The grant's subscription is established
			// by exact association only — see findGrantSession. No exact
			// association, no status: the grant stays parked rather than
			// borrowing a status from an unrelated session.
			const session = findGrantSession(sessions, grant);
			if (!session) {
				const matchCount = sessions.filter(
					(/** @type {any} */ s) => s && isGrantSession(s, grant)
				).length;
				console.error(
					`applyPendingGrants: grant unresolved (${matchCount} exact-match checkout sessions among ${sessions.length} scanned) for ${email}; keeping grant for owner resolution`
				);
				return null;
			}
			// The session's subscription field is the exact subscription
			// that checkout created — the same session.subscription →
			// subscriptions.retrieve chain the webhook itself uses.
			const subscriptionId =
				typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
			const subscription = await stripeClient.subscriptions.retrieve(subscriptionId);
			// Mise Partners: carry the referral code from the parked grant
			// onto the user row so first-payment attribution can find it.
			// The grant is the single source for brand-new users.
			const refCode = grant.ref_code ? { ref_code: grant.ref_code } : {};
			if (subscription.status !== 'canceled') {
				updates = {
					role: 'agency',
					plan: grant.plan,
					// Verbatim from Stripe: trialing stays trialing, active
					// stays active, past_due stays past_due.
					subscription_status: subscription.status,
					// subscription_past_due_since is deliberately NOT
					// written by this path — not cleared, not stamped. An
					// established timestamp (stamped by the webhook from
					// the invoice event that caused the past_due) must
					// survive grant application, and first-login time
					// would fabricate the start of the 14-day grace
					// clock; subscription.js fails OPEN on an undatable
					// past_due, so leaving the field untouched is safe.
					stripe_customer_id: grant.stripe_customer_id,
					...refCode
				};
			} else {
				// The associated subscription itself is canceled (e.g. the
				// buyer cancelled before first login): apply the grant's
				// true state, mirroring the webhook's
				// customer.subscription.deleted update. The person did
				// buy, so role and customer id are still written — the
				// access policy reads status, and 'canceled' is read-only
				// with plan 'none'. ONE deliberate deviation from the
				// webhook's deleted-case payload (which writes
				// subscription_past_due_since: null, +server.js L501),
				// per owner instruction: this path never writes that
				// field at all, so an established past-due timestamp is
				// never erased here.
				updates = {
					role: 'agency',
					plan: 'none',
					subscription_status: 'canceled',
					stripe_customer_id: grant.stripe_customer_id,
					...refCode
				};
			}
		} catch (reconcileErr) {
			console.error(
				'applyPendingGrants: Stripe status reconciliation failed; keeping grant for retry:',
				reconcileErr
			);
			return null;
		}
		const { error: promoteErr } = await admin.from('users').update(updates).eq('id', user.id);
		if (promoteErr) {
			// Promotion failed: keep the grant so the next page load
			// retries instead of losing the paid plan.
			console.error('applyPendingGrants promotion failed:', promoteErr);
			return null;
		}
		// Clickwrap audit trail: log the ToS/Privacy acceptance now that the
		// user row exists. Idempotent — a redelivered grant re-run won't
		// duplicate because the grant is deleted below.
		if (grant.tos_version) {
			const { error: acceptErr } = await admin.from('terms_acceptances').insert({
				user_id: user.id,
				email,
				ip_address: grant.consent_ip || null,
				accepted_at: grant.consent_at || new Date().toISOString(),
				tos_version: grant.tos_version,
				privacy_version: grant.privacy_version || 'unknown',
				user_agent: grant.consent_ua || null
			});
			if (acceptErr) {
				console.error('applyPendingGrants terms acceptance log failed:', acceptErr.message);
				// Non-fatal: the grant still applies. The missing audit row
				// is logged for manual backfill.
			}
		}
		await admin.from('pending_agency_grants').delete().eq('email', email);
		// Report the plan actually applied ('none' when the subscription
		// was already canceled — see the reconciliation above).
		return updates.plan;
	} catch (err) {
		console.error('applyPendingGrants failed:', err);
		return null;
	}
}

/**
 * Exact-association test: is this the Checkout session a parked grant
 * was parked from? The grant was parked from ONE Checkout session (the
 * webhook's checkout.session.completed handler), and that session's
 * metadata carries the same consent_at the webhook persisted onto the
 * grant — so the association is exact string equality, never a time
 * comparison: session metadata email == grant email, plan == grant
 * plan, and metadata consent_at == grant consent_at. Consent_at
 * equality is MANDATORY: when the grant carries no consent_at there is
 * no exact association at all (email + plan equality alone is not one),
 * so no session can match and the grant stays unresolved. The session
 * must also name the subscription it created (`subscription` non-null)
 * — that field is the exact subscription whose status the grant
 * application applies.
 *
 * @param {any} session
 * @param {any} grant
 */
function isGrantSession(session, grant) {
	if (!session?.subscription) return false;
	// No persisted consent value on the grant → no exact association.
	if (grant?.consent_at == null) return false;
	if (session.metadata?.email !== grant?.email) return false;
	if (session.metadata?.plan !== grant?.plan) return false;
	if (session.metadata?.consent_at !== grant.consent_at) return false;
	return true;
}

/**
 * Find the grant's exact Checkout session, or null when the association
 * is absent (zero exact matches) or ambiguous (more than one). The
 * caller treats null as UNRESOLVED: the grant stays parked and no
 * status is guessed.
 *
 * @param {any[]} sessions
 * @param {any} grant
 * @returns {any} the uniquely matching session, or null
 */
export function findGrantSession(sessions, grant) {
	const matches = (sessions || []).filter(
		(/** @type {any} */ s) => s && isGrantSession(s, grant)
	);
	return matches.length === 1 ? matches[0] : null;
}
