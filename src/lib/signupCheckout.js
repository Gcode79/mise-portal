// Signup checkout creation, extracted from the /signup action so the
// duplicate-attempt protection can be unit-tested against a fake Stripe.
//
// Duplicate protection: every signup attempt carries a stable attemptId
// (minted by the page load, round-tripped through a hidden form field).
// Both Stripe creates use idempotency keys derived from the attemptId PLUS
// a hash of the attempt-stable parameters, so:
//  - an exact retry (double-click, browser retry, concurrent duplicate)
//    replays the original customer/session instead of creating new ones;
//  - an in-page correction under the same token (the homepage modal lets
//    the user switch plan or fix their email and resubmit) derives a
//    DIFFERENT key and creates fresh objects — no idempotency_error from
//    Stripe, and no stale session replayed for the old plan/email;
//  - a genuinely new attempt (fresh page render) gets a fresh attemptId
//    and is fully independent.
// Email alone is never treated as proof of ownership or as a dedup key.
//
// Partial failure: if session creation fails after the customer exists, a
// retry with the same attempt + params replays the customer create (same
// key, same params) and only then creates the session — no second customer.
//
// Clickwrap metadata: Stripe idempotent replay requires byte-identical
// params per key, so the session is created with attempt-stable metadata
// only (plan/email/ref/version literals). The per-request consent fields
// (ip/ua/timestamp) are written immediately afterwards via sessions.update,
// so the webhook still sees the full clickwrap record at completion time.
// Consent is written exactly once per session: after creation the session
// is retrieved, and when consent_at is already present the update is
// skipped entirely — a retry must never overwrite the first attempt's
// consent evidence with a fresh timestamp. (The create response cannot
// answer this: an idempotent replay returns the ORIGINAL create-time
// response, whose metadata predates any update.) If the update — or the
// retrieve that guards it — fails, the attempt FAILS (throws) rather than
// proceeding without verified consent evidence: a retry with the same
// attempt + params replays the create (no duplicate), re-checks the
// session, and lands the update if it is still missing, so the consent
// metadata is in place before any successful attempt completes.

/**
 * Small synchronous deterministic string hash (FNV-1a, hex output).
 * Used ONLY to derive idempotency keys from attempt parameters — this is
 * key derivation, not a security hash.
 * @param {string} input
 * @returns {string}
 */
function paramHash(input) {
	let h = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * @param {object} args
 * @param {any} args.stripe - Stripe client (real or test double).
 * @param {string} args.email - normalized buyer email.
 * @param {string} args.planKey - key into PLANS.
 * @param {string} args.priceId - Stripe price ID for the plan.
 * @param {string} args.refCode - validated affiliate code, '' when none.
 * @param {string | undefined} args.couponId - referral coupon ID env value.
 * @param {string} args.origin - request origin for success/cancel URLs.
 * @param {string} args.attemptId - stable identity of this signup attempt.
 * @param {{ tos_version: string, privacy_version: string, consent_ip: string, consent_ua: string, consent_at: string }} args.consent
 * @returns {Promise<any>} the created (or replayed) Checkout session.
 */
export async function createSignupCheckout({ stripe, email, planKey, priceId, refCode, couponId, origin, attemptId, consent }) {
	// Identity separation — two different things are being identified:
	//  - CUSTOMER identity = attemptId + email ONLY. The customer key must
	//    NOT include plan/price/ref/coupon: a plan change is a new Checkout
	//    attempt, never a new customer.
	//  - CHECKOUT-attempt identity = attemptId + the full stable parameter
	//    set { email, planKey, priceId, refCode, couponId } (session key,
	//    below). Any parameter change starts a new checkout for the same
	//    customer; an exact retry replays the same one.
	const customer = await stripe.customers.create(
		{ email },
		{ idempotencyKey: `mise_signup_${attemptId}_${paramHash(email)}_customer` }
	);

	// Mise Partners referee incentive: 20% off the first year for referred
	// signups. The coupon is created once in the Stripe Dashboard;
	// STRIPE_REFERRAL_COUPON_ID names it. Unset → no discount, signup
	// proceeds normally.
	/** @type {Array<{ coupon: string }>} */
	const discounts = [];
	if (refCode && couponId) {
		discounts.push({ coupon: couponId });
	}

	// Attempt-stable metadata only — no per-request values (consent ip/ua/at
	// differ between the original request and a retry and would make Stripe
	// reject the replay as an idempotency conflict).
	const createMetadata = {
		plan: planKey,
		email,
		...(refCode ? { ref_code: refCode } : {}),
		tos_version: consent.tos_version,
		privacy_version: consent.privacy_version
	};

	const session = await stripe.checkout.sessions.create(
		{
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
			success_url: `${origin}/dashboard?welcome=agency`,
			cancel_url: `${origin}/signup?plan=${planKey}`,
			metadata: createMetadata,
			subscription_data: {
				trial_period_days: 7,
				metadata: { plan: planKey, email, ...(refCode ? { ref_code: refCode } : {}) }
			}
		},
		{
			idempotencyKey: `mise_signup_${attemptId}_${paramHash(
				JSON.stringify({ email, planKey, priceId, refCode, couponId })
			)}_session`
		}
	);

	// Attach the per-request clickwrap fields now that the session exists —
	// unless an earlier try of this same attempt already did. Retrieve the
	// session's CURRENT metadata (a replayed create above returns the
	// original create-time response, which never shows the update): if
	// consent_at is already there, the first attempt's consent evidence
	// stands and the update is skipped, so a retry cannot restamp it. If it
	// is absent, write it now. A failure of either call fails the whole
	// attempt (the caller's catch returns the friendly 500): checkout must
	// not proceed silently without verified consent evidence.
	const current = await stripe.checkout.sessions.retrieve(session.id);
	if (!current.metadata?.consent_at) {
		await stripe.checkout.sessions.update(session.id, {
			metadata: {
				...createMetadata,
				consent_ip: consent.consent_ip,
				consent_ua: consent.consent_ua,
				consent_at: consent.consent_at
			}
		});
	}

	return session;
}
