// POST /api/partners/click — click beacon. Stats only, never payout.
// Flag-gated: 404s while the mise_partners flag is OFF.
//
// NOTE: affiliate_clicks' timestamp column is `clicked_at` (migration
// 042) — there is no created_at. Querying a nonexistent column here
// made every count error and silently disabled tracking entirely
// (caught in the 2026-12-31 audit; the test stub now validates
// column names against the real schema).
//
// Abuse posture: this endpoint is unauthenticated and affiliate codes
// are guessable (FIRSTNAME-XXXX), so without ceilings anyone can
// inflate click stats unboundedly. Per-affiliate and global hourly
// ceilings bound the table growth; over-ceiling (or a failed count
// read) answers like a normal untracked click and inserts nothing.
// Legitimate landing-page clicks sit orders of magnitude under these.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS } from '$lib/features.js';
import { findAffiliateByCode } from '$lib/affiliates.js';

const PER_AFFILIATE_HOURLY_CEILING = 1000;
const GLOBAL_HOURLY_CEILING = 10000;

export const POST = async ({ request }) => {
	if (!(await isFeatureEnabled(FLAG_MISE_PARTNERS))) {
		return json({ error: 'Not found' }, { status: 404 });
	}
	let payload;
	try {
		payload = await request.json();
	} catch {
		return json({ ok: true, tracked: false });
	}
	const admin = getAdminClient();
	const affiliate = await findAffiliateByCode(admin, payload?.code);
	if (!affiliate) return json({ ok: true, tracked: false });

	const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
	const { count: globalCount, error: globalError } = await admin
		.from('affiliate_clicks')
		.select('id', { count: 'exact', head: true })
		.gte('clicked_at', hourAgo);
	if (globalError || (globalCount ?? 0) >= GLOBAL_HOURLY_CEILING) {
		if (!globalError) console.log('partners click: global ceiling suppression');
		return json({ ok: true, tracked: false });
	}
	const { count: affiliateCount, error: affiliateError } = await admin
		.from('affiliate_clicks')
		.select('id', { count: 'exact', head: true })
		.eq('affiliate_id', affiliate.id)
		.gte('clicked_at', hourAgo);
	if (affiliateError || (affiliateCount ?? 0) >= PER_AFFILIATE_HOURLY_CEILING) {
		if (!affiliateError) console.log('partners click: per-affiliate ceiling suppression');
		return json({ ok: true, tracked: false });
	}

	const { error } = await admin.from('affiliate_clicks').insert({
		id: `clk_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`,
		affiliate_id: affiliate.id,
		landing_page: String(payload?.landing_page || '').slice(0, 200) || null
	});
	if (error) console.error('partners click log failed:', error.message);
	return json({ ok: true, tracked: !error });
};
