// POST /api/founding-interest
// Lead capture for the founding-cohort band on the landing page. Anonymous
// (no session), so the insert goes through the service-role client and RLS
// stays switched on for the table with no policies — deny-all to anon and
// authenticated, exactly like pending_agency_grants.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { sendEmail } from '$lib/email.js';
import { serverEnv } from '$lib/serverEnv.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_NAME = 120;
const MAX_EMAIL = 254;
const CHALLENGES = new Set(['organized', 'approvals', 'paid-first', 'tools']);

// Global abuse ceilings (review item). The per-email window below is
// keyed on an attacker-controlled address — rotating emails walks
// straight past it, and every accepted insert also fires an owner
// notification. So: (1) a GLOBAL hourly ceiling on captures, answered
// exactly like a success with nothing persisted; (2) the owner
// notification is throttled to at most one per NOTIFY_MIN_GAP_MS —
// leads are still captured, the inbox/quota flood is not. Both ride
// created_at reads on the same table (no IP column exists and no
// schema change is bundled with this); a future IP column or edge
// rate-limit can tighten (1) further.
const GLOBAL_HOURLY_CEILING = 120;
const NOTIFY_MIN_GAP_MS = 5 * 60 * 1000;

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

	// Honeypot: the landing form renders a hidden 'website' field no person
	// fills. A filled value means a bot — answer exactly like a success and
	// persist nothing, so the form's user-facing behavior never changes.
	if (typeof payload.website === 'string' && payload.website.trim() !== '') {
		return json({ ok: true });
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

	// False when any suppression/globals CHECK failed or the notify
	// throttle is active: the lead is still captured, only the owner
	// email is skipped (fail closed on the notification leg, never on
	// capture).
	let mayNotify = true;
	try {
		const admin = getAdminClient();

		// Duplicate suppression + rate posture, read from the capture table
		// itself (the codebase has no rate-limit store; this anonymous insert
		// path is service-role only, so the check rides the same client). The
		// dedupe key is (email, challenge) — the table's capture context; the
		// rate window is per-email. Both suppressions answer like a success
		// and persist nothing. A failed CHECK never loses a real lead: it
		// logs and falls through to the insert (but skips the owner email).
		const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
		const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
		const { data: recent, error: recentError } = await admin
			.from('founding_interest')
			.select('challenge, created_at')
			.ilike('email', email.replace(/([%_\\])/g, '\\$1'))
			.gte('created_at', dayAgo);
		if (recentError) {
			console.error('founding-interest suppression check failed:', recentError.message);
			mayNotify = false;
		} else if (Array.isArray(recent)) {
			const inLastHour = recent.filter((r) => r.created_at >= hourAgo).length;
			if (inLastHour >= 5) {
				console.log('founding-interest: rate suppression (no values logged)');
				return json({ ok: true });
			}
			if (recent.some((r) => (r.challenge ?? null) === challenge)) {
				console.log('founding-interest: duplicate suppression (no values logged)');
				return json({ ok: true });
			}
		}

		// Global ceiling + notify throttle (see constants above). One
		// bounded read of the last hour's captures serves both.
		const { data: lastHour, error: globalError } = await admin
			.from('founding_interest')
			.select('created_at')
			.gte('created_at', hourAgo)
			.limit(GLOBAL_HOURLY_CEILING + 1);
		if (globalError) {
			console.error('founding-interest global check failed:', globalError.message);
			mayNotify = false;
		} else if (Array.isArray(lastHour)) {
			if (lastHour.length >= GLOBAL_HOURLY_CEILING) {
				console.log('founding-interest: global ceiling suppression (no values logged)');
				return json({ ok: true });
			}
			const notifyGapAgo = new Date(Date.now() - NOTIFY_MIN_GAP_MS).toISOString();
			if (lastHour.some((r) => r.created_at >= notifyGapAgo)) {
				console.log('founding-interest: notify throttle active (no values logged)');
				mayNotify = false;
			}
		}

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

	// Owner notification through the app's own sendEmail path. Best-effort
	// by the callers' convention: sendEmail throws on failure, the capture
	// is already saved, so a failed notification logs and never fails the
	// submission. reply_to is the lead's own address (deliberate, per the
	// codebase's reply_to convention) so the owner can answer directly.
	if (mayNotify) {
		try {
			const { env } = serverEnv();
			const notifyTo = env.FOUNDING_NOTIFY_EMAIL || 'hello@miseportal.com';
			await sendEmail(
				notifyTo,
				`New founding interest: ${name}`,
				`A new founding-interest capture landed on the Mise landing page.\n\nName: ${name}\nEmail: ${email}\nBiggest headache: ${challenge ?? '(not answered)'}\n\nReply to this email to reach them directly.`,
				'Mise Portal',
				email
			);
		} catch (e) {
			console.error('founding-interest notify failed:', /** @type {any} */ (e)?.message);
		}
	}

	return json({ ok: true });
};
