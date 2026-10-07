// POST /api/partners/click — click beacon. Stats only, never payout.
// Flag-gated: 404s while the mise_partners flag is OFF.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS } from '$lib/features.js';
import { findAffiliateByCode } from '$lib/affiliates.js';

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
	const { error } = await admin.from('affiliate_clicks').insert({
		id: `clk_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`,
		affiliate_id: affiliate.id,
		landing_page: String(payload?.landing_page || '').slice(0, 200) || null
	});
	if (error) console.error('partners click log failed:', error.message);
	return json({ ok: true, tracked: !error });
};
