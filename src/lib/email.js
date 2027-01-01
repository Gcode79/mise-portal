// src/lib/email.js
// Resend helper, moved verbatim out of dashboard/[id]/+page.server.js so the
// vault can reuse it instead of adding a second mail path.
import { serverEnv, tryServerEnv } from './serverEnv.js';
import { buildInvoiceEmail as buildInvoiceContent } from './emailContent.js';
import { logEvent, errorText } from './log.js';

/**
 * Gmail routing helpers. Imported statically here (email.js is server-only)
 * and the Google modules are pulled in lazily so this file keeps working in
 * unit tests where $app/server does not resolve.
 */

/** @returns {Promise<boolean>} */
async function isGmailSendEnabled() {
	const { isFeatureEnabled, FLAG_GMAIL_SEND } = await import('./features.js');
	return isFeatureEnabled(FLAG_GMAIL_SEND);
}

/**
 * Send through the studio's Gmail when one is connected.
 * @param {{to: string, subject: string, text: string, fromName: string, replyTo: string | null, agencyId: string}} args
 * @returns {Promise<boolean>} true when Gmail handled it, false when the caller
 *   should fall back to Resend.
 */
async function sendViaStudioGmail({ to, subject, text, fromName, replyTo, agencyId }) {
	const { getAdminClient } = await import('./supabaseAdmin.js');
	const { gmailAvailableFor, sendViaGmail } = await import('./gmail.js');
	const { ensureAccessToken, GMAIL_TABLE } = await import('./googleDrive.js');
	const { serverEnv: se } = await import('./serverEnv.js');

	const { env } = se();
	if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return false;

	const admin = getAdminClient();
	const conn = await gmailAvailableFor(admin, agencyId);
	if (!conn) return false;

	const accessToken = await ensureAccessToken(
		admin,
		conn.userId,
		{ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
		GMAIL_TABLE
	);

	await sendViaGmail(accessToken, {
		to,
		subject,
		body: text,
		// Gmail sends as the authenticated mailbox. The From header is the
		// studio's own connected address, never caller-supplied.
		from: conn.email,
		fromName: fromName || conn.email,
		replyTo: replyTo || conn.email
	});
	console.log('Gmail accepted the email for studio', agencyId);
	return true;
}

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

/** @param {string} to @param {string} subject @param {string} text @param {string} [fromName] @param {string | null} [replyTo] @param {string | null} [agencyId] */
export const sendEmail = async (to, subject, text, fromName = 'Mise Portal', replyTo = null, agencyId = null) => {
	// Gmail first: when the studio connected their mailbox and the flag is on,
	// their client-facing mail goes out from their own address. Any failure
	// falls through to Resend — a broken Gmail must never silently swallow an
	// invoice or a vault release notice.
	if (agencyId && (await isGmailSendEnabled())) {
		try {
			const sent = await sendViaStudioGmail({ to, subject, text, fromName, replyTo, agencyId });
			if (sent) return;
		} catch (e) {
			console.error('Gmail send failed, falling back to system email:', /** @type {any} */ (e)?.message);
		}
	}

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

	// White-label sending domain: when the studio has a verified custom
	// domain with email DNS verified, mail sends from it instead of the
	// shared auth@miseportal.com mailbox. Unverified/missing → shared
	// mailbox, never a half-configured domain.
	let from = `${fromName} <auth@miseportal.com>`;
	if (agencyId) {
		try {
			const { getAdminClient } = await import('./supabaseAdmin.js');
			const { getVerifiedSendingDomain } = await import('./studioDomains.js');
			const domain = await getVerifiedSendingDomain(getAdminClient(), agencyId);
			if (domain) from = `${fromName} <hello@${domain}>`;
		} catch (e) {
			console.error('sending-domain lookup failed, using shared mailbox:', /** @type {any} */ (e)?.message);
		}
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
				// domain is the studio's verified custom domain when set,
				// else the shared mailbox until custom domains exist.
				// reply_to routes client replies to the studio, not the
				// unmonitored sending mailbox.
				from,
				to: to,
				subject: subject,
				text: text,
				...(replyTo ? { reply_to: replyTo } : {})
			})
		});
	} catch (err) {
		logEvent('error', 'email.resend_fetch_failed', { message: errorText(err) });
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
 * @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null, releasableCount?: number | null, retainerLabel?: string | null }} args
 */
export function buildInvoiceEmail(args) {
	return buildInvoiceContent(/** @type {any} */ ({ ...args, baseUrl: portalBaseUrl() }));
}

/** Send the invoice email. Best-effort: logs, never throws.
 * @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null, releasableCount?: number | null, retainerLabel?: string | null }} args
 */
export async function sendInvoiceEmail({ project, agency, invoice, milestoneTitle = null, releasableCount = null, retainerLabel = null }) {
	if (!project?.client_email) return;
	try {
		const { subject, body, fromName } = buildInvoiceEmail({ project, agency, invoice, milestoneTitle, releasableCount, retainerLabel });
		await sendEmail(project.client_email, subject, body, fromName, agency?.email ?? null, agency?.id ?? null);
	} catch (err) {
		logEvent('error', 'email.invoice_failed', { message: errorText(err) });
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
		logEvent('error', 'email.studio_payment_failed', { message: errorText(err) });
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
		logEvent('error', 'email.studio_payment_recovered', { message: errorText(err) });
	}
}

/**
 * Tell a CLIENT a contract is ready for their signature, with the portal link.
 * Best-effort: logs, never throws.
 * @param {{ email: string, projectName?: string | null, contractTitle?: string | null, studioName?: string | null, studioEmail?: string | null, agencyId?: string | null, whiteLabel?: boolean }} args
 */
export async function sendContractEmail({ email, projectName = null, contractTitle = null, studioName = null, studioEmail = null, agencyId = null, whiteLabel = false }) {
	if (!email) return;
	const studio = studioName || 'Your studio';
	const link = `${portalBaseUrl()}/project`;
	const subject = `${studio} sent you a contract to sign`;
	const body =
		`Hello,\n\n${studio} has sent you a contract${contractTitle ? ` — "${contractTitle}"` : ''}${projectName ? ` for ${projectName}` : ''} — ready for your signature.\n\n` +
		`Please review it and sign in your client portal:\n${link}\n\n` +
		`If you have questions about the terms, reply to this email and it will reach the studio directly.\n\n` +
		`— ${whiteLabel ? studio : 'The Mise team'}`;
	try {
		await sendEmail(email, subject, body, studio, studioEmail ?? null, agencyId);
	} catch (err) {
		logEvent('error', 'email.contract_failed', { message: errorText(err) });
	}
}

/**
 * Tell a STUDIO OWNER their client signed a contract.
 * Best-effort: logs, never throws.
 * @param {{ email: string, studioName?: string | null, contractTitle?: string | null, signerName?: string | null, projectName?: string | null, respondentEmail?: string | null, questionCount?: number, isNew?: boolean }} args
 */
export async function notifyStudioIntakeSubmitted({ email, studioName = null, projectName = null, respondentEmail = null, questionCount = 0, isNew = false }) {
	if (!email) return;
	const name = studioName || 'there';
	const subject = isNew
		? `New intake response${projectName ? ` for ${projectName}` : ''}`
		: `Intake updated${projectName ? ` for ${projectName}` : ''}`;
	const body =
		`Hello ${name},\n\n${respondentEmail || 'Your client'} has ${isNew ? 'submitted' : 'updated'} their intake answers${projectName ? ` for ${projectName}` : ''} (${questionCount} question${questionCount === 1 ? '' : 's'}).\n\n` +
		`Read the responses in your project dashboard.\n\n` +
		`— The Mise team`;
	try {
		await sendEmail(email, subject, body);
	} catch (err) {
		logEvent('error', 'email.studio_intake_submitted', { message: errorText(err) });
	}
}

/** @param {{ email: string, studioName?: string | null, contractTitle?: string | null, signerName?: string | null, projectName?: string | null }} args */
export async function notifyStudioContractSigned({ email, studioName = null, contractTitle = null, signerName = null, projectName = null }) {
	if (!email) return;
	const name = studioName || 'there';
	const subject = `Contract signed${signerName ? ` by ${signerName}` : ''}`;
	const body =
		`Hello ${name},\n\n${signerName || 'Your client'} has signed${contractTitle ? ` "${contractTitle}"` : ' the contract'}${projectName ? ` for ${projectName}` : ''}.\n\n` +
		`The signed record — including the signature hash and timestamp — is in your project dashboard.\n\n` +
		`— The Mise team`;
	try {
		await sendEmail(email, subject, body);
	} catch (err) {
		logEvent('error', 'email.studio_contract_signed', { message: errorText(err) });
	}
}
