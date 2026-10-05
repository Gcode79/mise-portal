// POST /api/founding-interest
// Lead capture for the founding-cohort band on the landing page. Anonymous
// (no session), so the insert goes through the service-role client and RLS
// stays switched on for the table with no policies — deny-all to anon and
// authenticated, exactly like pending_agency_grants.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_NAME = 120;
const MAX_EMAIL = 254;
const CHALLENGES = new Set(['organized', 'approvals', 'paid-first', 'tools']);

/** @param {string} error @returns {Response} */
const bad = (error) => json({ error }, { status: 400 });

export const POST = async ({ request }) => {
	let payload;
	try {
		payload = await request.json();
	} catch {
		return bad('Invalid request body.');
	}

	if (!payload || typeof payload !== 'object') {
		return bad('Invalid request body.');
	}

	const name = typeof payload.name === 'string' ? payload.name.trim() : '';
	const email = typeof payload.email === 'string' ? payload.email.trim() : '';
	const challenge = typeof payload.challenge === 'string' && CHALLENGES.has(payload.challenge)
		? payload.challenge
		: null;

	if (!name || name.length > MAX_NAME) {
		return bad('Please enter your name.');
	}
	if (!email || email.length > MAX_EMAIL || !EMAIL_RE.test(email)) {
		return bad('Please enter a valid email address.');
	}

	try {
		const admin = getAdminClient();
		const { error } = await admin.from('founding_interest').insert({ name, email, challenge });
		if (error) {
			// Not logged with values — this table holds names and email addresses.
			console.error('founding-interest insert failed:', error.message);
			return json({ error: 'Could not save that. Please try again.' }, { status: 500 });
		}
	} catch (e) {
		console.error('founding-interest handler error:', /** @type {any} */ (e)?.message);
		return json({ error: 'Could not save that. Please try again.' }, { status: 500 });
	}

	return json({ ok: true });
};
