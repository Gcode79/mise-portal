// Agency signup: pick a plan -> Stripe Checkout. The webhook promotes the
// buyer to role='agency' on payment (immediately, or via a pending grant
// applied on first login for brand-new users).
import { fail, redirect } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { PLANS, PLAN_ORDER, PLAN_PRICE_ENV } from '$lib/pricing.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS, FLAG_WHITELABEL_LAUNCH, FLAG_NO_CARD_TRIAL } from '$lib/features.js';
import { TRIAL_INTENT_COOKIE, TRIAL_PLAN } from '$lib/noCardTrial.js';
import { normalizeRefCode, findAffiliateByCode, REF_COOKIE_NAME } from '$lib/affiliates.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';

// Preventive containment of the paid signup action (owner Executive Ruling
// 2026-12-03 21:30 HST). While true, the signup action refuses before any
// Stripe object is created. See the gate inside actions.signup.
const PAID_SIGNUP_CONTAINED = true;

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
	return {
		plans: PLANS,
		planOrder: PLAN_ORDER,
		selectedPlan: validPlan,
		refCode,
		partnersOn,
		whitelabelLive,
		noCardTrial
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

		// PREVENTIVE CONTAINMENT (owner Executive Ruling 2026-12-03 21:30 HST):
		// paid signup is closed until the payment-to-entitlement grant path is
		// remediated. This gate fires before any Stripe object exists — no
		// customer, no checkout session, no charge is possible through this
		// action while it stands. Lifting containment is removing this check,
		// through the same release gates that installed it. The manual
		// disposition process remains the contingency for edge cases.
		if (PAID_SIGNUP_CONTAINED) {
			return fail(503, {
				email,
				plan: planKey,
				error:
					'Paid signups are paused while we complete a billing upgrade. Nothing was charged. Join the waitlist at hello@miseportal.com and we will reach out the moment signups reopen.'
			});
		}

		if (!email) {
			return fail(400, { email, plan: planKey, error: 'Email is required.' });
		}
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
			return fail(400, { email, plan: planKey, error: 'Enter a valid email address.' });
		}
		if (!PLANS[/** @type {keyof typeof PLANS} */ (planKey)]) {
			return fail(400, { email, error: 'Choose a plan to continue.' });
		}
		// White-Label purchase path: closed until the whitelabel_launch flag
		// flips (parked posture). The flag alone isn't enough — the Stripe
		// price ID must also exist (Joshua's Dashboard step).
		if (planKey === 'whitelabel' && !(await isFeatureEnabled(FLAG_WHITELABEL_LAUNCH))) {
			return fail(400, { email, plan: planKey, error: 'White-Label is coming soon — pick Solo or Studio to start today.' });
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
			return fail(400, { email, plan: planKey, error: 'Please agree to the Terms of Service and Privacy Policy to continue.' });
		}

		const priceId = env[PLAN_PRICE_ENV[/** @type {keyof typeof PLAN_PRICE_ENV} */ (planKey)]];
		if (!priceId) {
			console.error(`Signup blocked: missing ${PLAN_PRICE_ENV[/** @type {keyof typeof PLAN_PRICE_ENV} */ (planKey)]} env var`);
			return fail(500, { email, plan: planKey, error: 'Billing is not configured yet. Please try again later.' });
		}
		if (!env.STRIPE_SECRET_KEY) {
			console.error('Signup blocked: missing STRIPE_SECRET_KEY env var');
			return fail(500, { email, plan: planKey, error: 'Billing is not configured yet. Please try again later.' });
		}

		try {
			// Constructed inside the action (not at module scope) so a missing
			// or invalid key fails here with a friendly message instead of
			// crashing the whole route at import time.
			const stripe = new Stripe(env.STRIPE_SECRET_KEY);
			const customer = await stripe.customers.create({ email });
			// Mise Partners referee incentive: 20% off the first year for
			// referred signups. The coupon is created once in the Stripe
			// Dashboard (Joshua owns it); STRIPE_REFERRAL_COUPON_ID names it.
			// Unset → no discount applied, signup proceeds normally.
			/** @type {Array<{ coupon: string }>} */
			const discounts = [];
			if (refCode && env.STRIPE_REFERRAL_COUPON_ID) {
				discounts.push({ coupon: env.STRIPE_REFERRAL_COUPON_ID });
			}
			// Clickwrap audit trail: capture consent metadata at form time and
			// pass through Stripe metadata so the webhook can log it when the
			// user row is created. TOS_VERSION must match the "Last updated"
			// date on /terms.
			const session = await stripe.checkout.sessions.create({
				customer: customer.id,
				mode: 'subscription',
				ui_mode: 'hosted_page',
				billing_address_collection: 'auto',
				phone_number_collection: { enabled: false },
				automatic_tax: { enabled: false },
				allow_promotion_codes: false,
				payment_method_collection: 'always',
				submit_type: 'auto',
				integration_identifier: 'hosted_web_0001',
				origin_context: 'web',
				line_items: [{ price: priceId, quantity: 1 }],
				...(discounts.length > 0 ? { discounts } : {}),
				// Land on /dashboard, not /login. The dashboard load runs
				// applyPendingGrants(), which is what promotes a brand-new buyer
				// to role='agency'. Landing on /login stranded them there: that
				// route has no load, never calls applyPendingGrants, and the
				// ?welcome=agency param was read by nothing. A returning user with
				// an active session is redirected to /login by hooks.server.js and
				// ends up back here, so the grant still applies.
				success_url: `${url.origin}/dashboard?welcome=agency`,
				cancel_url: `${url.origin}/signup?plan=${planKey}`,
				metadata: {
					plan: planKey,
					email,
					...(refCode ? { ref_code: refCode } : {}),
					tos_version: '2026-10-05',
					privacy_version: '2026-09-30',
					consent_ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('cf-connecting-ip') || 'unknown',
					consent_ua: (request.headers.get('user-agent') || '').slice(0, 500),
					consent_at: new Date().toISOString()
				},
				subscription_data: {
					trial_period_days: 7,
					metadata: { plan: planKey, email, ...(refCode ? { ref_code: refCode } : {}) }
				}
			});
			throw redirect(303, /** @type {string} */ (session.url));
		} catch (err) {
			if (err && typeof err === 'object' && 'status' in err && err.status === 303) throw err;
			console.error('Signup checkout error:', err);
			return fail(500, { email, plan: planKey, error: 'Could not start checkout. Please try again.' });
		}
	}
};
