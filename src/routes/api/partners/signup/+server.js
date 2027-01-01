// POST /api/partners/signup — open enrollment for Mise Partners.
// Flag-gated: 404s while the mise_partners flag is OFF.
// Anonymous (no session): writes go through the service-role client; the
// affiliates table is deny-all under RLS.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS } from '$lib/features.js';
import { generateUniqueCode, normalizeRefCode } from '$lib/affiliates.js';
import { errorText } from '$lib/log.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PAYOUT_METHODS = ['cashapp', 'venmo', 'zelle', 'bank', 'other'];

// Global hourly ceiling on new affiliate rows (audit item): this
// endpoint is anonymous and stores payout details, so without a cap
// anyone can flood the table (and probe the returning-code lookup
// below) at unlimited rate while the flag is on. Partner signups are
// rare next to founding captures; 60/hour is far above legitimate
// launch volume. The returning-code behavior itself (handing the
// code back to whoever supplies the email) is a product decision —
// codes are attribution links, not credentials, and payout details
// never change on this path — but an emailed recovery link or edge
// rate-limit should replace it long-term (see docs/audit notes).
const GLOBAL_HOURLY_CEILING = 60;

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

	const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
	const { count: recentCount, error: countError } = await admin
		.from('affiliates')
		.select('id', { count: 'exact', head: true })
		.gte('created_at', hourAgo);
	if (countError) {
		// Fail open on the count read (the insert below still gates on
		// the DB actually working) — a signup must not die because a
		// stats query hiccuped. Logged message-only.
		console.error('partners signup ceiling check failed:', errorText(countError));
	} else if ((recentCount ?? 0) >= GLOBAL_HOURLY_CEILING) {
		console.log('partners signup: global ceiling suppression');
		return json({ error: 'Too many signups right now. Please try again later.' }, { status: 429 });
	}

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
