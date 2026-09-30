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
 * @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null }} args
 */
export function buildInvoiceEmail(args) {
	return buildInvoiceContent({ ...args, baseUrl: portalBaseUrl() });
}

/** Send the invoice email. Best-effort: logs, never throws.
 * @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null, releasableCount?: number | null }} args
 */
export async function sendInvoiceEmail({ project, agency, invoice, milestoneTitle = null, releasableCount = null }) {
	if (!project?.client_email) return;
	try {
		const { subject, body, fromName } = buildInvoiceEmail({ project, agency, invoice, milestoneTitle, releasableCount });
		await sendEmail(project.client_email, subject, body, fromName, agency?.email ?? null);
	} catch (err) {
		console.error('invoice email failed:', err);
	}
}
