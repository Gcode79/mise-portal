// POST /api/partners/signup — open enrollment for Mise Partners.
// Flag-gated: 404s while the mise_partners flag is OFF.
// Anonymous (no session): writes go through the service-role client; the
// affiliates table is deny-all under RLS.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS } from '$lib/features.js';
import { generateUniqueCode, normalizeRefCode } from '$lib/affiliates.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PAYOUT_METHODS = ['cashapp', 'venmo', 'zelle', 'bank', 'other'];

export const POST = async ({ request }) => {
	if (!(await isFeatureEnabled(FLAG_MISE_PARTNERS))) {
		return json({ error: 'Not found' }, { status: 404 });
	}
	let payload;
	try {
		payload = await request.json();
	} catch {
		return json({ error: 'Invalid request body.' }, { status: 400 });
	}
	const name = String(payload?.name || '').trim().slice(0, 120);
	const email = String(payload?.email || '').trim().toLowerCase().slice(0, 254);
	const payoutMethod = String(payload?.payout_method || '').trim().toLowerCase().slice(0, 24);
	const payoutDetails = String(payload?.payout_details || '').trim().slice(0, 200);

	if (!name) return json({ error: 'Please include your name.' }, { status: 400 });
	if (!EMAIL_RE.test(email)) return json({ error: 'Please include a valid email.' }, { status: 400 });
	if (!PAYOUT_METHODS.includes(payoutMethod)) {
		return json({ error: 'Please choose how we pay you.' }, { status: 400 });
	}

	const admin = getAdminClient();
	// Re-signup with the same email hands back the existing code — never
	// mints a second affiliate row for one person.
	const { data: existing } = await admin.from('affiliates').select('code').eq('email', email).maybeSingle();
	if (existing) {
		return json({ ok: true, code: existing.code, link: `https://miseportal.com/?ref=${existing.code}`, returning: true });
	}

	const code = await generateUniqueCode(admin, name);
	const id = `aff_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
	const { error } = await admin.from('affiliates').insert({
		id,
		code,
		name,
		email,
		payout_method: payoutMethod,
		payout_details: payoutDetails || null,
		status: 'active'
	});
	if (error) {
		console.error('partners signup failed:', error.message);
		return json({ error: 'Could not save that. Please try again.' }, { status: 500 });
	}
	return json({ ok: true, code, link: `https://miseportal.com/?ref=${code}` }, { status: 201 });
};
