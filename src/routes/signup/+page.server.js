// Agency signup: pick a plan -> Stripe Checkout. The webhook promotes the
// buyer to role='agency' on payment (immediately, or via a pending grant
// applied on first login for brand-new users).
import { fail, redirect } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { PLANS, PLAN_ORDER, PLAN_PRICE_ENV } from '$lib/pricing.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ url }) => {
	const raw = url.searchParams.get('plan') ?? '';
	const requested = raw.toLowerCase().replace(/-/g, '');
	const validPlan = Object.hasOwn(PLANS, requested) ? requested : 'studio';
	return {
		plans: PLANS,
		planOrder: PLAN_ORDER,
		selectedPlan: validPlan
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	signup: async ({ request, url }) => {
		const { env } = serverEnv();
		const formData = await request.formData();
		const email = (formData.get('email') || '').toString().trim().toLowerCase();
		const planKey = (formData.get('plan') || '').toString();

		if (!email) {
			return fail(400, { email, plan: planKey, error: 'Email is required.' });
		}
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
			return fail(400, { email, plan: planKey, error: 'Enter a valid email address.' });
		}
		if (!PLANS[/** @type {keyof typeof PLANS} */ (planKey)]) {
			return fail(400, { email, error: 'Choose a plan to continue.' });
		}
		if (planKey === 'whitelabel') {
			return fail(400, { email, plan: planKey, error: 'White-Label is coming soon — pick Solo or Studio to start today.' });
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
					tos_version: '2026-10-05',
					privacy_version: '2026-09-30',
					consent_ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('cf-connecting-ip') || 'unknown',
					consent_ua: (request.headers.get('user-agent') || '').slice(0, 500),
					consent_at: new Date().toISOString()
				},
				subscription_data: {
					trial_period_days: 14,
					metadata: { plan: planKey, email }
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
