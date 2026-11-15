// Agency signup: pick a plan -> Stripe Checkout. The webhook promotes the
// buyer to role='agency' on payment (immediately, or via a pending grant
// applied on first login for brand-new users).
import { fail, redirect } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv, tryServerEnv } from '$lib/serverEnv.js';
import { mintAttemptToken, validateAttemptToken } from '$lib/attemptToken.js';
import { PLANS, PLAN_ORDER, PLAN_PRICE_ENV } from '$lib/pricing.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS, FLAG_WHITELABEL_LAUNCH, FLAG_NO_CARD_TRIAL } from '$lib/features.js';
import { TRIAL_INTENT_COOKIE, TRIAL_PLAN } from '$lib/noCardTrial.js';
import { normalizeRefCode, findAffiliateByCode, REF_COOKIE_NAME } from '$lib/affiliates.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { createSignupCheckout } from '$lib/signupCheckout.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ url, cookies }) => {
	const raw = url.searchParams.get('plan') ?? '';
	const requested = raw.toLowerCase().replace(/-/g, '');
	const validPlan = Object.hasOwn(PLANS, requested) ? requested : 'studio';
	// Mise Partners: prefill the typed referral-code backup from the cookie.
	const partnersOn = await isFeatureEnabled(FLAG_MISE_PARTNERS);
	const refCode = partnersOn ? cookies.get(REF_COOKIE_NAME) || '' : '';
	const whitelabelLive = await isFeatureEnabled(FLAG_WHITELABEL_LAUNCH);
	const noCardTrial = await isFeatureEnabled(FLAG_NO_CARD_TRIAL);
	// Signed attempt token for this rendered form (see $lib/attemptToken.js):
	// the action derives Stripe idempotency keys from the attemptId, and
	// trusts the posted ID only when the signature binds it to this
	// issuance stamp. attemptIssuedAt is when the attempt was ISSUED —
	// never a consent time; consent is stamped by the action at submission.
	const attempt = await mintAttemptToken(tryServerEnv()?.env.STRIPE_SECRET_KEY);
	return {
		plans: PLANS,
		planOrder: PLAN_ORDER,
		selectedPlan: validPlan,
		refCode,
		partnersOn,
		whitelabelLive,
		noCardTrial,
		...attempt
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	// No-card trial (flag: no_card_trial): validate the same email + terms
	// as the paid path, then carry the intent in a cookie to the first
	// authenticated dashboard load, which applies it (applyNoCardTrial).
	// No Stripe session is created and no card is collected. The consent
	// fields ride the cookie so the apply can log the clickwrap acceptance
	// exactly like the paid path's grant flow. Version literals must match
	// the paid action's metadata below.
	startTrial: async ({ request, cookies }) => {
		if (!(await isFeatureEnabled(FLAG_NO_CARD_TRIAL))) {
			return fail(400, { error: 'That start option is not available right now.' });
		}
		const formData = await request.formData();
		const email = (formData.get('email') || '').toString().trim().toLowerCase();
		if (!email) {
			return fail(400, { email, error: 'Email is required.' });
		}
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
			return fail(400, { email, error: 'Enter a valid email address.' });
		}
		if (formData.get('terms_agreed') !== 'on') {
			return fail(400, { email, error: 'Please agree to the Terms of Service and Privacy Policy to continue.' });
		}
		cookies.set(
			TRIAL_INTENT_COOKIE,
			JSON.stringify({
				plan: TRIAL_PLAN,
				email,
				tos_version: '2026-10-05',
				privacy_version: '2026-09-30',
				consent_ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('cf-connecting-ip') || 'unknown',
				consent_ua: (request.headers.get('user-agent') || '').slice(0, 500),
				consent_at: new Date().toISOString()
			}),
			{ path: '/', httpOnly: true, sameSite: 'lax', maxAge: 3600 }
		);
		throw redirect(303, '/login');
	},

	signup: async ({ request, url }) => {
		const { env } = serverEnv();
		const formData = await request.formData();
		const email = (formData.get('email') || '').toString().trim().toLowerCase();
		const planKey = (formData.get('plan') || '').toString();
		// Attempt identity for duplicate protection (see $lib/signupCheckout.js
		// and $lib/attemptToken.js). The posted attemptId is trusted ONLY when
		// its HMAC signature verifies against the posted issuance stamp and
		// the stamp is fresh (>5 min in the future or >24 h old is rejected):
		// freshness alone binds nothing, since anyone can fabricate a recent
		// timestamp. On ANY validation failure, fall back to a fresh
		// server-minted token for this request — the per-request degraded
		// mode, which still protects this request's own Stripe calls; posted
		// values are never trusted unsigned. Every fail() below returns the
		// ACCEPTED trio: when the action fails, SvelteKit re-runs load (which
		// mints a FRESH token) and re-renders the form, so the forms prefer
		// the action-returned values — otherwise a retry after an error
		// would arrive under a new identity and create the duplicate
		// customer this mechanism exists to prevent.
		const postedAttempt = {
			attemptId: (formData.get('attempt_id') || '').toString(),
			attemptIssuedAt: (formData.get('attempt_issued_at') || '').toString(),
			attemptSig: (formData.get('attempt_sig') || '').toString()
		};
		const { attemptId, attemptIssuedAt, attemptSig } = (await validateAttemptToken(env.STRIPE_SECRET_KEY, postedAttempt))
			? postedAttempt
			: await mintAttemptToken(env.STRIPE_SECRET_KEY);

		if (!email) {
			return fail(400, { email, plan: planKey, attemptId, attemptIssuedAt, attemptSig, error: 'Email is required.' });
		}
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
			return fail(400, { email, plan: planKey, attemptId, attemptIssuedAt, attemptSig, error: 'Enter a valid email address.' });
		}
		if (!PLANS[/** @type {keyof typeof PLANS} */ (planKey)]) {
			return fail(400, { email, attemptId, attemptIssuedAt, attemptSig, error: 'Choose a plan to continue.' });
		}
		// White-Label purchase path: closed until the whitelabel_launch flag
		// flips (parked posture). The flag alone isn't enough — the Stripe
		// price ID must also exist (Joshua's Dashboard step).
		if (planKey === 'whitelabel' && !(await isFeatureEnabled(FLAG_WHITELABEL_LAUNCH))) {
			return fail(400, { email, plan: planKey, attemptId, attemptIssuedAt, attemptSig, error: 'White-Label is coming soon — pick Solo or Studio to start today.' });
		}
		// Mise Partners: typed referral-code backup. Invalid codes are
		// ignored (not errors) — attribution is a bonus, never a blocker.
		let refCode = '';
		if (await isFeatureEnabled(FLAG_MISE_PARTNERS)) {
			const rawRef = normalizeRefCode(formData.get('ref_code'));
			if (rawRef) {
				try {
					const affiliate = await findAffiliateByCode(getAdminClient(), rawRef);
					if (affiliate) refCode = affiliate.code;
				} catch {
					// Lookup failure must never block signup.
				}
			}
		}
		if (formData.get('terms_agreed') !== 'on') {
			return fail(400, { email, plan: planKey, attemptId, attemptIssuedAt, attemptSig, error: 'Please agree to the Terms of Service and Privacy Policy to continue.' });
		}

		const priceId = env[PLAN_PRICE_ENV[/** @type {keyof typeof PLAN_PRICE_ENV} */ (planKey)]];
		if (!priceId) {
			console.error(`Signup blocked: missing ${PLAN_PRICE_ENV[/** @type {keyof typeof PLAN_PRICE_ENV} */ (planKey)]} env var`);
			return fail(500, { email, plan: planKey, attemptId, attemptIssuedAt, attemptSig, error: 'Billing is not configured yet. Please try again later.' });
		}
		if (!env.STRIPE_SECRET_KEY) {
			console.error('Signup blocked: missing STRIPE_SECRET_KEY env var');
			return fail(500, { email, plan: planKey, attemptId, attemptIssuedAt, attemptSig, error: 'Billing is not configured yet. Please try again later.' });
		}

		try {
			// Constructed inside the action (not at module scope) so a missing
			// or invalid key fails here with a friendly message instead of
			// crashing the whole route at import time.
			const stripe = new Stripe(env.STRIPE_SECRET_KEY);
			// Clickwrap audit trail: the module passes consent through Stripe
			// metadata so the webhook can log it when the user row is created.
			// consent_at is THIS submission's server stamp — the moment this
			// request agreed to the terms — distinct from attemptIssuedAt,
			// which only records when the attempt was issued. TOS version
			// must match the "Last updated" date on /terms. Customer +
			// session creation (with attempt-scoped idempotency keys) lives
			// in $lib/signupCheckout.js.
			const session = await createSignupCheckout({
				stripe,
				email,
				planKey,
				priceId,
				refCode,
				couponId: env.STRIPE_REFERRAL_COUPON_ID,
				origin: url.origin,
				attemptId,
				attemptIssuedAt,
				consent: {
					tos_version: '2026-10-05',
					privacy_version: '2026-09-30',
					consent_ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('cf-connecting-ip') || 'unknown',
					consent_ua: (request.headers.get('user-agent') || '').slice(0, 500),
					consent_at: new Date().toISOString()
				}
			});
			throw redirect(303, /** @type {string} */ (session.url));
		} catch (err) {
			if (err && typeof err === 'object' && 'status' in err && err.status === 303) throw err;
			console.error('Signup checkout error:', err);
			return fail(500, { email, plan: planKey, attemptId, attemptIssuedAt, attemptSig, error: 'Could not start checkout. Please try again.' });
		}
	}
};
