// src/lib/email.js
// Resend helper, moved verbatim out of dashboard/[id]/+page.server.js so the
// vault can reuse it instead of adding a second mail path.
import { serverEnv, tryServerEnv } from './serverEnv.js';
import { buildInvoiceEmail as buildInvoiceContent } from './emailContent.js';

/**
 * Canonical public base URL for links in emails. Overridable per
 * environment via the PUBLIC_SITE_URL var; falls back to production so a
 * missing var can never produce a broken link.
 */
export function portalBaseUrl() {
	const rec = tryServerEnv();
	const configured = rec?.env?.PUBLIC_SITE_URL?.replace(/\/+$/, '');
	return configured || 'https://miseportal.com';
}

/** @param {string} to @param {string} subject @param {string} text @param {string} [fromName] @param {string | null} [replyTo] */
export const sendEmail = async (to, subject, text, fromName = 'Mise Portal', replyTo = null) => {
	// Resolved per-request: `$env/dynamic/private` compiles to an empty object.
	const { env } = serverEnv();
	const apiKey = env.RESEND_API_KEY;
	if (!apiKey || !to) {
		// Throw (don't silently "succeed"): a missing key or recipient means
		// the email was NOT sent, and callers like the reminder cron must
		// skip their bookkeeping instead of recording a phantom send. Every
		// sendEmail caller already guards with try/catch.
		throw new Error('Resend not configured: missing RESEND_API_KEY or recipient');
	}

	// A Resend 4xx/5xx is NOT delivered — throw so callers never mistake a
	// rejection for a send (the reminder cron skips bookkeeping on throw).
	let res;
	try {
		res = await fetch('https://api.resend.com/emails', {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${apiKey}`,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({
				// White-label: the studio's name is the sender; the sending
				// domain stays auth@miseportal.com until custom domains exist.
				// reply_to routes client replies to the studio, not the
				// unmonitored sending mailbox.
				from: `${fromName} <auth@miseportal.com>`,
				to: to,
				subject: subject,
				text: text,
				...(replyTo ? { reply_to: replyTo } : {})
			})
		});
	} catch (err) {
		console.error('Resend fetch error:', err);
		throw err;
	}
	if (!res.ok) {
		const detail = await res.text().catch(() => '');
		console.error(`Resend rejected the email (HTTP ${res.status}):`, detail.slice(0, 300));
		throw new Error(`Resend rejected the email (HTTP ${res.status})`);
	}
	try {
		const body = await res.json();
		if (body?.id) console.log('Resend accepted the email, id:', body.id);
	} catch {
		// Non-JSON success body — the 2xx already proves delivery was accepted.
	}
};

/**
 * Build the client-facing invoice email. Shared by issue and resend so the
 * two can never drift apart. Pure content lives in ./emailContent.js (unit
 * tested); this wrapper injects the environment base URL.
 * @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null, retainerLabel?: string | null }} args
 */
export function buildInvoiceEmail(args) {
	return buildInvoiceContent({ ...args, baseUrl: portalBaseUrl() });
}

/** Send the invoice email. Best-effort: logs, never throws.
 * @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null, releasableCount?: number | null, retainerLabel?: string | null }} args
 */
export async function sendInvoiceEmail({ project, agency, invoice, milestoneTitle = null, releasableCount = null, retainerLabel = null }) {
	if (!project?.client_email) return;
	try {
		const { subject, body, fromName } = buildInvoiceEmail({ project, agency, invoice, milestoneTitle, releasableCount, retainerLabel });
		await sendEmail(project.client_email, subject, body, fromName, agency?.email ?? null);
	} catch (err) {
		console.error('invoice email failed:', err);
	}
}

/**
 * Tell a STUDIO OWNER their Mise subscription payment failed. This is the
 * dunning email: the grace clock starts with this event, and the owner must
 * hear about it immediately — not discover a locked account weeks later.
 * Best-effort: logs, never throws.
 * @param {{ email: string, studioName?: string | null, plan?: string | null }} args
 */
export async function notifyStudioPaymentFailed({ email, studioName = null, plan = null }) {
	if (!email) return;
	const name = studioName || 'there';
	const subject = 'Action needed: your Mise subscription payment failed';
	const body =
		`Hello ${name},\n\nYour payment for the Mise ${plan ? plan + ' ' : ''}subscription didn't go through.\n\n` +
		`Your account is in a grace period — update your payment method to keep everything running:\n` +
		`${portalBaseUrl()}/settings#billing\n\n` +
		`If the card on file is current, check with your bank — a declined renewal often clears on its own, and we'll retry automatically.\n\n` +
		`— The Mise team`;
	try {
		await sendEmail(email, subject, body);
	} catch (err) {
		console.error('studio payment-failed email failed:', err);
	}
}

/**
 * Tell a STUDIO OWNER their Mise subscription recovered after a past-due
 * period. Closes the loop the dunning email opened.
 * Best-effort: logs, never throws.
 * @param {{ email: string, studioName?: string | null }} args
 */
export async function notifyStudioPaymentRecovered({ email, studioName = null }) {
	if (!email) return;
	const name = studioName || 'there';
	const subject = 'Your Mise subscription is active again';
	const body =
		`Hello ${name},\n\nGood news — your Mise subscription payment went through and your account is fully active again.\n\n` +
		`Thanks for sticking with us.\n\n` +
		`— The Mise team`;
	try {
		await sendEmail(email, subject, body);
	} catch (err) {
		console.error('studio payment-recovered email failed:', err);
	}
}
