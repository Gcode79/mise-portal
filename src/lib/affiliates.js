import { errorText } from './log.js';
// Mise Partners — affiliate program logic.
// Pure functions (zero imports) so they run in plain node for unit tests.
// Server handlers live in src/routes/api/partners/ and the Stripe webhook.
//
// Commission rule (approved 2026-10-07): one-time bounty —
//   200% of the referral's first monthly payment, OR
//   30% of the annual plan payment.
// All three tiers earn, White-Label included (its pre-launch exclusion
// was retired when the tier launched, 2026-10-27). One commission per customer, ever
// (UNIQUE on affiliate_attributions.user_id makes redeliveries no-ops).
// Paid after 60 retained paid days; 30-day clawback on refunds/chargebacks.

export const BOUNTY_MONTHLY_PCT = 200;
export const BOUNTY_ANNUAL_PCT = 30;
export const REF_COOKIE_NAME = 'mise_ref';
export const REF_COOKIE_DAYS = 90;
export const PAYOUT_QUALIFY_DAYS = 60;
export const CLAWBACK_DAYS = 30;

// Uppercase letters, digits, dashes only. Codes are generated, but typed
// codes (signup form manual entry) go through this too.
/** @param {any} code @returns {string} */
export function normalizeRefCode(code) {
	return String(code || '')
		.toUpperCase()
		.replace(/[^A-Z0-9-]/g, '')
		.slice(0, 24);
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

/** @param {number} n @returns {string} */
function randomSuffix(n = 4) {
	const bytes = crypto.getRandomValues(new Uint8Array(n));
	return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/**
 * CODE format: FIRSTNAME-XXXX (e.g. MARIA-7X2Q). Retries on collision.
 * @param {{ from: (table: string) => any }} admin service-role client
 * @param {string} name
 * @returns {Promise<string>}
 */
export async function generateUniqueCode(admin, name) {
	const stem =
		String(name || '')
			.split(/\s+/)[0]
			.toUpperCase()
			.replace(/[^A-Z]/g, '')
			.slice(0, 12) || 'PARTNER';
	for (let i = 0; i < 5; i++) {
		const code = `${stem}-${randomSuffix()}`;
		const { data } = await admin.from('affiliates').select('id').eq('code', code).maybeSingle();
		if (!data) return code;
	}
	// Fallback: uuid suffix can never collide in practice.
	return `${stem}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

/**
 * @param {{ from: (table: string) => any }} admin service-role client
 * @param {string} code
 * @returns {Promise<any|null>} the affiliate row, or null when unknown/inactive
 */
export async function findAffiliateByCode(admin, code) {
	const norm = normalizeRefCode(code);
	if (!norm) return null;
	const { data, error } = await admin.from('affiliates').select('*').eq('code', norm).maybeSingle();
	if (error || !data || data.status !== 'active') return null;
	return data;
}

/**
 * Commission math. amountCents is the actual first paid invoice amount.
 * Plan-agnostic: every tier, White-Label included, earns at the same rates.
 *
 * @param {number} amountCents first paid invoice amount in cents
 * @param {'month'|'year'} interval billing interval of that invoice
 * @returns {number} commission in cents
 */
export function commissionForAttribution(amountCents, interval) {
	if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
	if (interval === 'year') return Math.round(amountCents * (BOUNTY_ANNUAL_PCT / 100));
	return amountCents * (BOUNTY_MONTHLY_PCT / 100);
}

/**
 * Record the one-time attribution for a referred customer's first paid invoice.
 * Idempotent: UNIQUE(affiliate_attributions.user_id) makes concurrent or
 * redelivered calls no-ops — one commission per customer, ever.
 *
 * @param {{ from: (table: string) => any }} admin service-role client
 * @param {{ userId: string, plan: string, interval: 'month'|'year', amountCents: number }} args
 * @returns {Promise<{ id: string, commission_cents: number } | null>}
 */
export async function recordAttributionForFirstPayment(admin, { userId, plan, interval, amountCents }) {
	if (!userId) return null;
	const { data: user } = await admin.from('users').select('id, ref_code').eq('id', userId).maybeSingle();
	const refCode = normalizeRefCode(user?.ref_code);
	if (!refCode) return null;
	const affiliate = await findAffiliateByCode(admin, refCode);
	if (!affiliate) return null;

	const commission = commissionForAttribution(amountCents, interval);
	if (commission <= 0) return null;

	const id = `atr_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
	const payableAt = new Date(Date.now() + PAYOUT_QUALIFY_DAYS * 86400000).toISOString();
	const { data, error } = await admin
		.from('affiliate_attributions')
		.insert({
			id,
			affiliate_id: affiliate.id,
			user_id: userId,
			event_type: 'first_payment',
			plan,
			billing_interval: interval,
			amount_cents: amountCents,
			commission_cents: commission,
			status: 'pending',
			payable_at: payableAt
		})
		.select('id, commission_cents')
		.maybeSingle();
	// Conflict on UNIQUE(user_id) → already attributed; not an error.
	if (error) {
		if (/duplicate|unique|conflict/i.test(error.message || '')) return null;
		console.error('attribution insert failed:', errorText(error));
		throw new Error('attribution insert failed.');
	}
	return data ? { id: data.id, commission_cents: data.commission_cents } : null;
}

/**
 * Clawback: a refund/chargeback within CLAWBACK_DAYS of the attribution voids it.
 * @param {{ from: (table: string) => any }} admin service-role client
 * @param {string} stripeCustomerId
 * @returns {Promise<boolean>} true when an attribution was clawed back
 */
export async function clawbackAttribution(admin, stripeCustomerId) {
	if (!stripeCustomerId) return false;
	const { data: user } = await admin
		.from('users')
		.select('id')
		.eq('stripe_customer_id', stripeCustomerId)
		.maybeSingle();
	if (!user) return false;
	const cutoff = new Date(Date.now() - CLAWBACK_DAYS * 86400000).toISOString();
	const { data: rows } = await admin
		.from('affiliate_attributions')
		.select('id')
		.eq('user_id', user.id)
		.eq('status', 'pending')
		.gte('created_at', cutoff);
	if (!rows || rows.length === 0) return false;
	const { error } = await admin
		.from('affiliate_attributions')
		.update({ status: 'clawed_back' })
		.eq('user_id', user.id)
		.eq('status', 'pending');
	if (error) { console.error('clawback update failed:', errorText(error)); throw new Error('clawback update failed.'); }
	return true;
}
