import { redirect } from '@sveltejs/kit';
import { tryServerEnv } from '$lib/serverEnv.js';
import { mintAttemptToken } from '$lib/attemptToken.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS, FLAG_WHITELABEL_LAUNCH } from '$lib/features.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { findAffiliateByCode, REF_COOKIE_NAME, REF_COOKIE_DAYS } from '$lib/affiliates.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ url, cookies }) => {
	// White-Label launch: the plan card shows COMING SOON + waitlist while the
	// flag is off; full purchase CTA once Joshua flips it.
	const whitelabelLive = await isFeatureEnabled(FLAG_WHITELABEL_LAUNCH);
	const partnersEnabled = await isFeatureEnabled(FLAG_MISE_PARTNERS);
	// Mise Partners: ?ref=CODE drops a 90-day last-click cookie and logs the
	// click (stats only). Gated on the flag — while parked, ref params are
	// ignored entirely so no dead tracking exists.
	const ref = url.searchParams.get('ref');
	if (ref && partnersEnabled) {
		try {
			const admin = getAdminClient();
			const affiliate = await findAffiliateByCode(admin, ref);
			if (affiliate) {
				cookies.set(REF_COOKIE_NAME, affiliate.code, {
					path: '/',
					maxAge: REF_COOKIE_DAYS * 86400,
					httpOnly: false,
					sameSite: 'lax',
					secure: url.protocol === 'https:'
				});
				await admin.from('affiliate_clicks').insert({
					id: `clk_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`,
					affiliate_id: affiliate.id,
					landing_page: '/'
				});
			}
		} catch (e) {
			console.error('ref cookie handling failed:', /** @type {any} */ (e)?.message);
		}
	}
	// Signed attempt token for the signup modal form rendered from this
	// load (see $lib/attemptToken.js): the /signup action derives Stripe
	// idempotency keys from the attemptId and trusts the posted ID only
	// when the signature binds it to the issuance stamp. attemptIssuedAt
	// is when the attempt was ISSUED — never a consent time.
	const attempt = await mintAttemptToken(tryServerEnv()?.env.STRIPE_SECRET_KEY);
	return { whitelabelLive, partnersEnabled, ...attempt };
};

/** @type {import('./$types').Actions} */
export const actions = {
	logout: async ({ locals }) => {
		await locals.supabase.auth.signOut();
		throw redirect(303, '/login');
	}
};
