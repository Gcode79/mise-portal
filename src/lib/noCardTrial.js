import { errorText } from './log.js';
// No-card trial (flag: no_card_trial) — the local trial behind the test
// decided 2026-10-25. A studio that enters through the no-card path gets
// Studio-tier access for TRIAL_DAYS with no card on file; the card is
// asked at conversion through the existing Settings -> Billing checkout.
//
// Model: users.plan='studio', subscription_status='trialing',
// trial_ends_at=<start + TRIAL_DAYS>. trial_ends_at is what separates a
// LOCAL trial from a Stripe trial (Stripe trials leave it NULL; Stripe
// owns their end). The subscription policy (subscription.js) enforces
// the local end. A non-NULL trial_ends_at doubles as the used-marker:
// one local trial per studio, ever.
//
// The intent travels from /signup to the first authenticated dashboard
// load in a cookie (the no-card path inverts the paid flow: account
// first, entitlement second), and is applied there — the same lazy-apply
// shape as applyPendingGrants. MUST run with the service-role client.

export const TRIAL_DAYS = 7;
export const TRIAL_PLAN = 'studio';
export const TRIAL_INTENT_COOKIE = 'mise_nocard_trial';

/** @param {Date} start @returns {Date} */
export function trialEndsAt(start) {
	return new Date(start.getTime() + TRIAL_DAYS * 86400000);
}

/**
 * A user row is on a LOCAL trial when it is trialing with a local end.
 * @param {{ subscription_status?: string|null, trial_ends_at?: string|null } | null | undefined} user
 */
export function isLocalTrial(user) {
	return user?.subscription_status === 'trialing' && !!user?.trial_ends_at;
}

/**
 * @param {{ subscription_status?: string|null, trial_ends_at?: string|null } | null | undefined} user
 * @param {Date} [now]
 */
export function localTrialExpired(user, now = new Date()) {
	if (!isLocalTrial(user)) return false;
	const ends = new Date(/** @type {string} */ (user?.trial_ends_at));
	if (Number.isNaN(ends.getTime())) return false;
	return now.getTime() > ends.getTime();
}

/**
 * Whole days left on a local trial (0 on the final day), or null when the
 * user is not on one.
 * @param {{ subscription_status?: string|null, trial_ends_at?: string|null } | null | undefined} user
 * @param {Date} [now]
 * @returns {number|null}
 */
export function localTrialDaysLeft(user, now = new Date()) {
	if (!isLocalTrial(user)) return null;
	const ends = new Date(/** @type {string} */ (user?.trial_ends_at));
	if (Number.isNaN(ends.getTime())) return null;
	return Math.max(0, Math.ceil((ends.getTime() - now.getTime()) / 86400000));
}

/**
 * Eligibility for a local trial: never subscribed, never locally trialed.
 * Anyone with a Stripe customer on file has already had the paid path's
 * trial; anyone with a trial_ends_at has used the local one.
 * @param {{ subscription_status?: string|null, trial_ends_at?: string|null, stripe_customer_id?: string|null } | null | undefined} user
 */
export function noCardTrialEligible(user) {
	if (!user) return false;
	const status = user.subscription_status ?? 'none';
	if (status !== 'none') return false;
	if (user.trial_ends_at) return false;
	if (user.stripe_customer_id) return false;
	return true;
}

/**
 * Apply a pending no-card trial intent to a signed-in user. Re-checks the
 * flag and eligibility against the live users row — the cookie is intent,
 * never proof. `consent` (captured on /signup at form time) is logged to
 * terms_acceptances exactly like the paid path's grant flow.
 *
 * @param {any} admin service-role client
 * @param {{ id?: string, email?: string } | null | undefined} user auth user
 * @param {{ tos_version?: string, privacy_version?: string, consent_ip?: string, consent_ua?: string, consent_at?: string } | null} consent
 * @returns {Promise<boolean>} true when a trial was started
 */
export async function applyNoCardTrial(admin, user, consent) {
	if (!user?.id || !user?.email) return false;
	try {
		const { data: row, error } = await admin
			.from('users')
			.select('role, subscription_status, trial_ends_at, stripe_customer_id')
			.eq('id', user.id)
			.single();
		if (error || !row) return false;
		// Never demote or re-trial an admin; the intent is simply void.
		if (row.role === 'admin') return false;
		if (!noCardTrialEligible(row)) return false;

		const now = new Date();
		const { error: updateErr } = await admin
			.from('users')
			.update({
				role: 'agency',
				plan: TRIAL_PLAN,
				subscription_status: 'trialing',
				trial_ends_at: trialEndsAt(now).toISOString()
			})
			.eq('id', user.id);
		if (updateErr) {
			console.error('applyNoCardTrial update failed:', updateErr.message);
			return false;
		}
		if (consent?.tos_version) {
			const { error: acceptErr } = await admin.from('terms_acceptances').insert({
				user_id: user.id,
				email: user.email.trim().toLowerCase(),
				ip_address: consent.consent_ip || null,
				accepted_at: consent.consent_at || now.toISOString(),
				tos_version: consent.tos_version,
				privacy_version: consent.privacy_version || 'unknown',
				user_agent: consent.consent_ua || null
			});
			if (acceptErr) {
				// Non-fatal, same as the grant flow: the trial stands; the
				// missing audit row is logged for manual backfill.
				console.error('applyNoCardTrial terms acceptance log failed:', acceptErr.message);
			}
		}
		return true;
	} catch (err) {
		console.error('applyNoCardTrial failed:', errorText(err));
		return false;
	}
}
