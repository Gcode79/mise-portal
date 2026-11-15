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
// Session metadata layout — two groups with different rules:
//  - CREATE metadata (below) is attempt-stable and deterministic: plan,
//    email, ref_code?, the clickwrap version literals, and
//    attempt_issued_at (when the attempt was ISSUED — never a consent
//    time; see $lib/attemptToken.js). Stripe idempotent replay requires
//    byte-identical params per key, and every submission of an attempt
//    carries the same values, so replays are exact.
//  - The CONSENT UPDATE writes the acceptance trio — consent_at (the
//    agreeing submission's own server stamp), consent_ip, consent_ua —
//    via sessions.update immediately after creation, so the webhook
//    still sees the full clickwrap record at completion time.
//
// Consent-write invariant: attempt_issued_at and the version fields are
// immutable per attempt, and the acceptance trio is written EXACTLY ONCE
// per Checkout session — by whichever submission's update wins at
// Stripe's idempotency layer under that session's consent key — so the
// trio stored on a session is always one complete genuine submission's
// tuple: never mixed across submissions, never overwritten.
// Two mechanisms together guarantee it:
//  - Sequential path: after creation the session is retrieved, and when
//    consent_at is already present the update is skipped entirely — a
//    retry never overwrites the landed evidence. (The create response
//    cannot answer this: an idempotent replay returns the ORIGINAL
//    create-time response, whose metadata predates any update.)
//  - Concurrent path: two duplicates can both pass that retrieve check
//    before either updates. The update therefore carries an idempotency
//    key derived from the attempt AND the session it writes
//    (`mise_signup_<attemptId>_<sessionId>_consent`): the first writer's
//    params win; a second writer with different consent values gets an
//    idempotency_error, retrieves the session, and — finding consent_at
//    present — ADOPTS the winner's record and returns the session
//    successfully instead of overwriting it. (If consent_at is somehow
//    still absent, the error is rethrown: the attempt fails rather than
//    guessing.) The session scoping matters: an in-page correction
//    (plan/email change) mints a NEW session under the same attempt, and
//    that session needs its own consent write — an attempt-only key
//    would collide with the abandoned session's write and reject the
//    correction. Non-idempotency update or
//    retrieve failures also fail the attempt (throw): checkout must not
//    proceed silently without verified consent evidence. A later retry
//    with the same attempt + params replays the create (no duplicate),
//    re-checks the session, and lands the update if it is still missing,
//    so the consent metadata is in place before any successful attempt
//    completes.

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
 * @param {string} args.attemptIssuedAt - when the attempt was issued (signed at load; NOT a consent time).
 * @param {{ tos_version: string, privacy_version: string, consent_ip: string, consent_ua: string, consent_at: string }} args.consent - this submission's acceptance observations; consent_at is the action's per-submission server stamp.
 * @returns {Promise<any>} the created (or replayed) Checkout session.
 */
export async function createSignupCheckout({ stripe, email, planKey, priceId, refCode, couponId, origin, attemptId, attemptIssuedAt, consent }) {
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

	// Attempt-stable create metadata only (see the layout note at the top
	// of this file). The acceptance trio is deliberately NOT here: it is
	// per-submission, and a params difference would make Stripe reject an
	// idempotent replay as a conflict; the trio is written by the single
	// post-create update below instead.
	const createMetadata = {
		plan: planKey,
		email,
		...(refCode ? { ref_code: refCode } : {}),
		tos_version: consent.tos_version,
		privacy_version: consent.privacy_version,
		attempt_issued_at: attemptIssuedAt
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

	// Attach the acceptance trio now that the session exists — unless an
	// earlier submission of this same attempt already did. Retrieve the
	// session's CURRENT metadata (a replayed create above returns the
	// original create-time response, which never shows the update): if
	// consent_at is already there, the landed evidence stands and the
	// update is skipped (sequential path). If it is absent, write it —
	// under an idempotency key derived from the attempt and this session,
	// so when two concurrent submissions race past the retrieve check,
	// exactly one writer's tuple lands on this session (concurrent path;
	// see the invariant at the top of this file). A failure of either
	// call fails the whole attempt
	// (the caller's catch returns the friendly 500): checkout must not
	// proceed silently without verified consent evidence.
	const current = await stripe.checkout.sessions.retrieve(session.id);
	if (!current.metadata?.consent_at) {
		try {
			await stripe.checkout.sessions.update(
				session.id,
				{
					metadata: {
						...createMetadata,
						consent_ip: consent.consent_ip,
						consent_ua: consent.consent_ua,
						consent_at: consent.consent_at
					}
				},
				{ idempotencyKey: `mise_signup_${attemptId}_${session.id}_consent` }
			);
		} catch (err) {
			if (!err || typeof err !== 'object' || /** @type {any} */ (err).type !== 'idempotency_error') throw err;
			// Another submission of this attempt won the consent write at
			// Stripe's idempotency layer. Adopt the winner's record: if
			// consent_at is now on the session, the stored trio is one
			// complete genuine submission's tuple and this call succeeds
			// with it. If it is still absent, the error stands — fail
			// rather than guess at the consent state.
			const after = await stripe.checkout.sessions.retrieve(session.id);
			if (!after.metadata?.consent_at) throw err;
		}
	}

	return session;
}
