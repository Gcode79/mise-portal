// ============================================================
// entitlement.js — the permanent payment-to-entitlement correction.
//
// The defect this replaces: a completed paid signup was bound to an
// account by EMAIL ONLY. The webhook parked the purchase in
// pending_agency_grants keyed by email, and the first later login with
// that email consumed it. Email equality is not ownership proof, so the
// path was frozen under linkage containment (2026-11-15) and paid
// signups were preventively contained (2026-12-03).
//
// The correction binds the purchase to an AUTHENTICATED account before
// any money moves:
//   1. The paid signup action requires a signed-in session and stamps
//      the server-side user id into the checkout session metadata
//      (resolveSignupBinding below — the id never comes from form data).
//   2. The Stripe webhook, on checkout.session.completed, applies the
//      entitlement DIRECTLY to that user's row (applyBoundCheckoutGrant)
//      and writes the clickwrap acceptance against the same user id.
//   3. Sessions WITHOUT a bound user id (Payment Link purchases, legacy
//      sessions) get NO automatic entitlement — they remain evidence for
//      the manual disposition process, exactly as under containment.
//      The email-keyed grant path stays frozen permanently; this module
//      supersedes it for new purchases rather than unfreezing it.
//
// Failure contract: a failed entitlement write THROWS, so the webhook
// fails and Stripe retries — the same posture as the cancellation path.
// A purchase must never be silently swallowed. The terms-acceptance
// insert is the one non-fatal leg (the entitlement stands; the missing
// audit row is logged for backfill), matching applyNoCardTrial.
// ============================================================

/**
 * Decide whether a paid-signup attempt may proceed to checkout.
 * The binding is the authenticated session's user, never form input.
 *
 * @param {{ id?: string, email?: string } | null | undefined} user locals.user
 * @param {string} formEmail the email entered on the signup form (normalised)
 * @returns {{ ok: true, userId: string } | { ok: false, reason: 'unauthenticated' | 'email_mismatch' }}
 */
export function resolveSignupBinding(user, formEmail) {
	if (!user?.id) return { ok: false, reason: 'unauthenticated' };
	const accountEmail = (user.email || '').trim().toLowerCase();
	const entered = (formEmail || '').trim().toLowerCase();
	if (!accountEmail || accountEmail !== entered) return { ok: false, reason: 'email_mismatch' };
	return { ok: true, userId: user.id };
}

/**
 * Apply a bound checkout's entitlement to the buyer's own users row.
 *
 * @param {any} admin service-role Supabase client
 * @param {{
 *   userId: string,
 *   email: string,
 *   planKey: string | null,
 *   customerId: string,
 *   subscriptionStatus: string,
 *   guard?: { canceledAt: string | null, previousId: string | null, subscriptionId: string },
 *   consent?: { tos_version?: string, privacy_version?: string, consent_ip?: string, consent_ua?: string, consent_at?: string } | null
 * }} grant
 * @returns {Promise<{ applied: boolean, reason?: string, plan?: string | null }>}
 */
export async function applyBoundCheckoutGrant(admin, grant) {
	const { userId, email, planKey, customerId, subscriptionStatus, consent } = grant;
	if (!userId) return { applied: false, reason: 'no_user_id' };

	const { data: row, error: readErr } = await admin
		.from('users')
		.select('id, email, role')
		.eq('id', userId)
		.single();
	if (readErr || !row) {
		// The account is authenticated by construction, so its row is
		// created by the handle_new_user trigger on first login. A missing
		// row means the binding and the database disagree — fail loudly
		// (the webhook retries) rather than falling back to email matching.
		throw new Error(`bound grant: no users row for bound user ${userId}`);
	}
	// Defense in depth: the row the id resolves to must be the account
	// whose email the checkout was created for. A mismatch means the
	// binding was tampered with or the account changed email mid-flow;
	// either way, write nothing and surface it.
	const rowEmail = (row.email || '').trim().toLowerCase();
	if (rowEmail !== (email || '').trim().toLowerCase()) {
		console.error('bound grant: email mismatch for bound user', userId);
		return { applied: false, reason: 'email_mismatch' };
	}

	/** @type {Record<string, unknown>} */
	const update = {
		plan: planKey,
		subscription_status: subscriptionStatus,
		stripe_customer_id: customerId
	};
	// Never demote an admin (the applyNoCardTrial precedent).
	if (row.role !== 'admin') update.role = 'agency';

	// Commit the entitlement and its subscription identity together. A
	// concurrent cancellation or replacement invalidates the guard read.
	const guard = grant.guard;
	if (guard) {
		update.stripe_subscription_id = guard.subscriptionId;
		update.canceled_at = null;
	}
	let write = admin.from('users').update(update).eq('id', userId);
	if (guard) {
		write = guard.canceledAt === null
			? write.is('canceled_at', null) : write.eq('canceled_at', guard.canceledAt);
		write = guard.previousId === null
			? write.is('stripe_subscription_id', null) : write.eq('stripe_subscription_id', guard.previousId);
		write = write.eq('email', row.email).select('id');
	}
	const { data: written, error: updateErr } = await write;
	if (guard && !updateErr && written?.length !== 1) {
		throw new Error('bound grant: account changed during checkout, retry required');
	}
	if (updateErr) {
		throw new Error(`bound grant: users update failed: ${updateErr.message}`);
	}

	if (consent?.tos_version) {
		// Idempotency under the webhook's claim-after design: a redelivery
		// that arrives before the event claim re-runs this function. The
		// users update above is naturally idempotent; the acceptance insert
		// is not, so it is guarded on the deterministic consent timestamp
		// the signup action stamped into the session metadata.
		const acceptedAt = consent.consent_at || new Date().toISOString();
		const { data: existing } = await admin
			.from('terms_acceptances')
			.select('id')
			.eq('user_id', userId)
			.eq('accepted_at', acceptedAt)
			.maybeSingle();
		if (!existing) {
			const { error: acceptErr } = await admin.from('terms_acceptances').insert({
				user_id: userId,
				email: rowEmail,
				ip_address: consent.consent_ip || null,
				accepted_at: acceptedAt,
				tos_version: consent.tos_version,
				privacy_version: consent.privacy_version || 'unknown',
				user_agent: consent.consent_ua || null
			});
			if (acceptErr) {
				// Non-fatal, same as the trial flow: the entitlement stands;
				// the missing audit row is logged for manual backfill.
				console.error('bound grant: terms acceptance log failed:', acceptErr.message);
			}
		}
	}

	return { applied: true, plan: planKey };
}
