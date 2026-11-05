// src/lib/vaultRelease.js
//
// SERVER-ONLY. The single release path for the vault.
//
// Two triggers, one implementation:
//   - manual: the studio clicks "Mark paid & release" (vault +page.server.js)
//   - automatic: a verified Stripe webhook (Connect invoice payment)
// Both funnel through these functions so the guarded update, the activity
// trail, and the client email can never drift apart.
//
// Never import from client code: this module reaches the service_role client.
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { sendEmail, portalBaseUrl } from '$lib/email.js';
import { moneyEmailRecipients } from './moneyRecipients.js';

/**
 * Send a money email to every recipient, one send per address (so neither
 * party sees the other's email). Best-effort per address: logged, never
 * thrown — matches the module's convention.
 * @param {string[]} recipients
 * @param {string} logLabel
 * @param {[string, string, (string | undefined)?, (string | null)?]} toArgs
 * @param {string | null} [agencyId] - white-label sending-domain resolution
 * @returns {Promise<void>}
 */
async function sendMoneyEmail(recipients, logLabel, toArgs, agencyId = null) {
	for (const to of recipients) {
		try {
			await sendEmail(to, ...toArgs, agencyId);
		} catch (err) {
			console.error(`${logLabel} failed for ${to}:`, err);
		}
	}
}

/**
 * Release one locked vault file. Idempotent: the UPDATE only touches the row
 * when it is still locked (released_at IS NULL), so a double call — manual
 * click plus webhook, or a replayed webhook — releases exactly once.
 *
 * @param {{ project: any, fileId: string, releasedBy: string | null, reason?: string }} args
 * @returns {Promise<{ released: boolean, fileName: string | null }>}
 */
export async function releaseVaultFile({ project, fileId, releasedBy, reason }) {
	const admin = getAdminClient();

	const { data: file } = await admin
		.from('project_files')
		.select('id, file_name')
		.eq('id', fileId)
		.eq('project_id', project.id)
		.eq('is_vault', true)
		.is('deleted_at', null)
		.maybeSingle();

	if (!file) throw new Error('File not found in this vault.');

	const { data: updated, error: relErr } = await admin
		.from('project_files')
		.update({ released_at: new Date().toISOString(), released_by: releasedBy })
		.eq('id', fileId)
		.eq('project_id', project.id)
		.eq('is_vault', true)
		.is('released_at', null)
		.is('deleted_at', null)
		.select('id');

	if (relErr) throw new Error(`vault release failed: ${relErr.message}`);

	// updated is empty when the row was already released — idempotent no-op.
	if (!updated || updated.length === 0) {
		return { released: false, fileName: file.file_name };
	}

	await logRelease(admin, project.id, reason ?? `Released ${file.file_name} — the client can now download it`);
	await notifyClient(project, [file.file_name]);

	return { released: true, fileName: file.file_name };
}

/**
 * Release every locked vault file on a project. Used by the payment path:
 * a paid invoice releases the project's finals.
 *
 * Single UPDATE...RETURNING statement (no select-then-update gap), so
 * concurrent releasers cannot double-count or mis-report: only still-locked
 * rows move, and the returned rows are exactly the rows that moved.
 *
 * @param {{ project: any, releasedBy?: string | null, reason?: string }} args
 * @returns {Promise<{ releasedCount: number, fileNames: string[] }>}
 */
export async function releaseLockedVaultFiles({ project, releasedBy = null, reason }) {
	const admin = getAdminClient();

	const now = new Date().toISOString();
	const { data: released, error: relErr } = await admin
		.from('project_files')
		.update({ released_at: now, released_by: releasedBy })
		.eq('project_id', project.id)
		.eq('is_vault', true)
		.is('released_at', null)
		.is('deleted_at', null)
		.select('id, file_name');

	if (relErr) throw new Error(`vault release failed: ${relErr.message}`);

	const names = (released || []).map(/** @param {{ file_name: string }} f */ (f) => f.file_name);
	if (names.length === 0) return { releasedCount: 0, fileNames: [] };

	await logRelease(
		admin,
		project.id,
		reason ??
			`Released ${names.length} file${names.length === 1 ? '' : 's'} (${names.join(', ')}) — the client can now download`
	);
	await notifyClient(project, names);

	return { releasedCount: names.length, fileNames: names };
}

/** @param {any} admin @param {string} projectId @param {string} description */
async function logRelease(admin, projectId, description) {
	const { error } = await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: 'vault_release',
		description
	});
	if (error) console.error('vault release activity log failed:', error);
}

/**
 * Email the client that files are ready. Best-effort: a failed send is
 * logged, never thrown — the release itself must not roll back because
 * Resend had a bad minute. Exported so the Stripe webhook can send it
 * AFTER the payment RPC commits (email must never be inside the
 * transaction).
 * @param {any} project @param {string[]} fileNames @param {string | null} [payerEmail]
 */
export async function notifyClient(project, fileNames, payerEmail = null) {
	const recipients = moneyEmailRecipients(project, payerEmail);
	if (recipients.length === 0 || fileNames.length === 0) return;
	const admin = getAdminClient();
	// agencyBrand (below) is a hoisted function declaration — safe to call here.
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const subject =
		fileNames.length === 1
			? `${studioName} released ${fileNames[0]} — ${project.project_name}`
			: `${studioName} released ${fileNames.length} files — ${project.project_name}`;
	const fileList =
		fileNames.length === 1
			? fileNames[0]
			: fileNames.map((n) => `• ${n}`).join('\n');
	const body =
		`Hello,\n\nGreat news — ${studioName} has released your files for ${project.project_name}:\n\n` +
		`${fileList}\n\n` +
		`Download them anytime from your client portal:\n` +
		`${portalBaseUrl()}/project/${project.id}\n\n` +
		`Thank you for your business,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	await sendMoneyEmail(recipients, 'vault release email', [
		subject,
		body,
		whiteLabel ? studioName : 'Mise Portal',
		ownerEmail
	], project.agency_id);
}

/**
 * Resolve the studio's branding for owner/client money emails.
 * @param {any} admin @param {string | null | undefined} agencyId
 */
export async function agencyBrand(admin, agencyId) {
	let studioName = 'Your studio';
	let whiteLabel = false;
	let ownerEmail = null;
	if (!agencyId) return { studioName, whiteLabel, ownerEmail };
	try {
		const { data: agency } = await admin
			.from('users')
			.select('studio_name, hide_mise_branding, plan, email')
			.eq('id', agencyId)
			.maybeSingle();
		if (agency?.studio_name) studioName = agency.studio_name;
		whiteLabel = agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
		ownerEmail = agency?.email ?? null;
	} catch {
		// fall back to generics
	}
	return { studioName, whiteLabel, ownerEmail };
}

/**
 * Payment receipt for the CLIENT. Sent on EVERY paid invoice — even when no
 * files were released — so a paying customer always has a paper trail.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, milestoneTitle?: string | null, releasedCount?: number, payerEmail?: string | null }} args
 */
export async function sendPaymentReceipt({ project, invoice, milestoneTitle = null, releasedCount = 0, payerEmail = null }) {
	const recipients = moneyEmailRecipients(project, payerEmail);
	if (recipients.length === 0) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const paidAt = invoice.paid_at ? new Date(invoice.paid_at) : new Date();
	const subject = `Payment receipt — $${amount} — ${project.project_name}`;
	const body =
		`Hello,\n\nThank you — ${studioName} received your payment of $${amount} for ${project.project_name}` +
		(milestoneTitle ? ` (milestone: ${milestoneTitle})` : '') +
		` on ${paidAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}.\n\n` +
		(releasedCount > 0
			? `${releasedCount} file${releasedCount === 1 ? ' has' : 's have'} been released and ${releasedCount === 1 ? 'is' : 'are'} ready to download in your client portal:\n`
			: `View your invoice anytime in your client portal:\n`) +
		`${portalBaseUrl()}/project/${project.id}?tab=invoices\n\n` +
		`Thank you for your business,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	await sendMoneyEmail(recipients, 'payment receipt email', [
		subject,
		body,
		whiteLabel ? studioName : 'Mise Portal',
		ownerEmail
	], project.agency_id);
}

/**
 * Tell the STUDIO OWNER a client paid. Money should never arrive silently.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, releasedCount?: number, feeCents?: number | null }} args
 */
export async function notifyOwnerPayment({ project, invoice, releasedCount = 0, feeCents = null }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment received — $${amount} for ${project.project_name}`;
	// Show the real economics when the webhook captured the application fee:
	// gross, platform fee, studio net. Without it the owner sees only gross.
	const feeLine =
		typeof feeCents === 'number' && feeCents >= 0
			? `\nPlatform fee: $${(feeCents / 100).toFixed(2)} — your net: $${((invoice.amount_cents - feeCents) / 100).toFixed(2)}\n`
			: '';
	const body =
		`Good news — ${project.client_email || 'your client'} just paid $${amount} for ${project.project_name}.${feeLine}\n` +
		(releasedCount > 0
			? `${releasedCount} locked file${releasedCount === 1 ? ' was' : 's were'} released to the client automatically.\n\n`
			: `No locked files were pending release on this payment.\n\n`) +
		`Review it in your dashboard:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner payment email failed:', err);
	}
}

/**
 * Tell the STUDIO OWNER a second payment landed on an invoice that was
 * already marked paid. With in-flight session reuse this should be rare,
 * but when it happens money was captured twice — the studio must review
 * and refund, not discover it in a payout report.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any }} args
 */
export async function notifyOwnerDuplicatePayment({ project, invoice }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Duplicate payment — $${amount} for ${project.project_name}`;
	const body =
		`Heads up — a second $${amount} payment landed for ${project.project_name} (${project.client_email || 'your client'}), but the invoice was already marked paid.\n\n` +
		`The client may have been charged twice. Please review in Stripe and issue a refund for the duplicate if so:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner duplicate-payment email failed:', err);
	}
}

/**
 * Tell the STUDIO OWNER a payment completed against a VOIDED invoice.
 * The money moved but the invoice is dead: no files released, no receipt.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any }} args
 */
export async function notifyOwnerVoidPayment({ project, invoice }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment on a voided invoice — $${amount} for ${project.project_name}`;
	const body =
		`Heads up — a $${amount} payment completed for ${project.project_name} (${project.client_email || 'your client'}), but the invoice was already voided.\n\n` +
		`No files were released and the invoice stays void. Please review in Stripe and refund the client if appropriate.\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner void-payment email failed:', err);
	}
}

/**
 * Tell the CLIENT their payment landed on a voided invoice.
 * Paper trail plus the refund expectation, so they are never left guessing.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, payerEmail?: string | null }} args
 */
export async function notifyClientVoidPayment({ project, invoice, payerEmail = null }) {
	const recipients = moneyEmailRecipients(project, payerEmail);
	if (recipients.length === 0) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment received — ${project.project_name} (voided invoice)`;
	const body =
		`Hello,\n\n${studioName} received your payment of $${amount} for ${project.project_name}, but the invoice it was for had already been voided.\n\n` +
		`No files were released against this payment. ${studioName} will review and issue a refund if appropriate — you don't need to do anything.\n\n` +
		`Thank you,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	await sendMoneyEmail(recipients, 'client void-payment email', [
		subject,
		body,
		whiteLabel ? studioName : 'Mise Portal',
		ownerEmail
	], project.agency_id);
}

/**
 * Tell the CLIENT they were charged twice for the same invoice.
 * The studio gets its own alert via notifyOwnerDuplicatePayment; the person
 * who was actually double-charged must hear it directly too.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, payerEmail?: string | null }} args
 */
export async function notifyClientDuplicatePayment({ project, invoice, payerEmail = null }) {
	const recipients = moneyEmailRecipients(project, payerEmail);
	if (recipients.length === 0) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Duplicate payment — $${amount} — ${project.project_name}`;
	// Honest copy: the second charge is flagged, not confirmed released
	// (nothing new released — the invoice was already paid), and no refund
	// is promised here because there is no tracked refund process yet.
	// The studio reviews in Stripe and handles the client directly.
	const body =
		`Hello,\n\n${studioName} received a second payment of $${amount} for ${project.project_name}. The invoice was already marked paid, so this extra payment was not applied to any new invoice.\n\n` +
		`Your studio has been alerted and will review the duplicate charge — you'll hear from them directly about next steps. You don't need to do anything right now.\n\n` +
		`Thank you,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	await sendMoneyEmail(recipients, 'client duplicate-payment email', [
		subject,
		body,
		whiteLabel ? studioName : 'Mise Portal',
		ownerEmail
	], project.agency_id);
}

/**
 * Tell the CLIENT their payment attempt failed, with a safe retry path.
 * The invoice stays open and payable — this is a notice, not a state change.
 * The unlock promise is conditional: only invoices with locked files pending
 * release may claim the files unlock on payment.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, releasableCount?: number | null, payerEmail?: string | null }} args
 */
export async function notifyClientPaymentFailed({ project, invoice, releasableCount = null, payerEmail = null }) {
	const recipients = moneyEmailRecipients(project, payerEmail);
	if (recipients.length === 0) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment didn't go through — ${project.project_name} ($${amount})`;
	// Deliberately no processor failure detail: the raw Stripe message is
	// owner-facing (see notifyOwnerPaymentFailed). The client gets plain,
	// actionable copy.
	const unlockLine =
		(releasableCount ?? 0) > 0
			? `The invoice is still open — try again from your portal, where your files unlock automatically on payment:\n`
			: `The invoice is still open — try again from your portal:\n`;
	const body =
		`Hello,\n\nYour payment of $${amount} for ${project.project_name} didn't go through.\n\nYou haven't been charged. ` +
		unlockLine +
		`${portalBaseUrl()}/project/${project.id}?tab=invoices\n\n` +
		`Thank you,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	await sendMoneyEmail(recipients, 'client payment-failed email', [
		subject,
		body,
		whiteLabel ? studioName : 'Mise Portal',
		ownerEmail
	], project.agency_id);
}

/**
 * Tell the STUDIO OWNER a client payment failed, so they can follow up.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, reason?: string | null }} args
 */
export async function notifyOwnerPaymentFailed({ project, invoice, reason = null }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment failed — $${amount} for ${project.project_name}`;
	const body =
		`Heads up — a $${amount} payment attempt for ${project.project_name} (${project.client_email || 'your client'}) failed` +
		(reason ? `: ${reason}` : '') +
		`.\n\nThe invoice is still open. Consider reaching out to the client or re-sending the invoice from your dashboard:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner payment-failed email failed:', err);
	}
}

/**
 * Tell the STUDIO OWNER a client invoice was fully refunded.
 * The invoice is marked refunded and the files its payment released are
 * re-locked — but files already downloaded cannot be un-downloaded, and
 * the email says so. Files released before migration 021 (no invoice
 * stamp) are NOT auto re-locked; the owner reconciles those manually.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, relockedCount?: number }} args
 */
export async function notifyOwnerInvoiceRefunded({ project, invoice, relockedCount = 0 }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Refund processed — $${amount} for ${project.project_name}`;
	const body =
		`Heads up — a full refund of $${amount} was processed for ${project.project_name} (${project.client_email || 'your client'}).\n\n` +
		`The invoice is marked refunded. ` +
		(relockedCount > 0
			? `${relockedCount} locked file${relockedCount === 1 ? ' was' : 's were'} re-locked automatically.\n\n`
			: `No released files were attributed to this invoice, so nothing was re-locked automatically.\n\n`) +
		`Note: files the client already downloaded cannot be un-downloaded. If any files were released before the refund-tracking update, re-lock them manually from your dashboard:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner refund email failed:', err);
	}
}

/**
 * Tell the CLIENT their payment was refunded. An honest receipt: the amount,
 * where the money goes, and what it means for their files — no claim that
 * downloaded files can be taken back.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, payerEmail?: string | null }} args
 */
export async function notifyClientInvoiceRefunded({ project, invoice, payerEmail = null }) {
	const recipients = moneyEmailRecipients(project, payerEmail);
	if (recipients.length === 0) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Refund processed — $${amount} — ${project.project_name}`;
	const body =
		`Hello,\n\n${studioName} has processed a full refund of $${amount} for ${project.project_name}.\n\n` +
		`The funds return to your original payment method — most refunds arrive within 5–10 business days, depending on your bank.\n\n` +
		`Access to any not-yet-downloaded files from this invoice has been re-locked in your portal. If anything looks wrong, reply to this email.\n\n` +
		`Thank you,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	await sendMoneyEmail(recipients, 'client refund email', [
		subject,
		body,
		whiteLabel ? studioName : 'Mise Portal',
		ownerEmail
	], project.agency_id);
}

/**
 * Tell the STUDIO OWNER a PARTIAL refund landed. The invoice stays paid and
 * the files stay released — the remaining balance is still owed.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, refundedCents: number }} args
 */
export async function notifyOwnerPartialRefund({ project, invoice, refundedCents }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const refunded = (refundedCents / 100).toFixed(2);
	const subject = `Partial refund — $${refunded} on the $${amount} invoice — ${project.project_name}`;
	const body =
		`Heads up — a partial refund of $${refunded} was processed on the $${amount} invoice for ${project.project_name} (${project.client_email || 'your client'}).\n\n` +
		`The invoice stays paid and the released files stay released — the remaining $${((invoice.amount_cents - refundedCents) / 100).toFixed(2)} is still owed.\n\n` +
		`Review it in your dashboard:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner partial-refund email failed:', err);
	}
}

/**
 * Tell the STUDIO OWNER a payment dispute was opened. The invoice is marked
 * disputed; funds are contested, not yet pulled — files stay released until
 * the dispute resolves, so a frivolous claim can't freeze deliverables.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, reason?: string | null, dueBy?: string | null }} args
 */
export async function notifyOwnerDisputeCreated({ project, invoice, reason = null, dueBy = null }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment dispute opened — $${amount} — ${project.project_name}`;
	const body =
		`Heads up — a payment dispute was opened on the $${amount} invoice for ${project.project_name} (${project.client_email || 'your client'}).` +
		(reason ? `\n\nReason given: ${reason}.` : '') +
		(dueBy ? `\nEvidence is due by ${dueBy}.` : '') +
		`\n\nThe invoice is marked disputed. The funds are contested but not yet pulled — released files stay released until the dispute resolves.\n\n` +
		`Submit evidence in your Stripe Dashboard, then track the outcome here:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner dispute-created email failed:', err);
	}
}

/**
 * Tell the CLIENT a dispute was opened on their payment. Neutral, factual —
 * not an accusation. They usually opened it with their bank; this just keeps
 * them informed that the studio knows.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, payerEmail?: string | null }} args
 */
export async function notifyClientDisputeCreated({ project, invoice, payerEmail = null }) {
	const recipients = moneyEmailRecipients(project, payerEmail);
	if (recipients.length === 0) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment dispute noted — $${amount} — ${project.project_name}`;
	const body =
		`Hello,\n\nA dispute was opened with the bank on your $${amount} payment for ${project.project_name}. ${studioName} has been notified and is reviewing it.\n\n` +
		`You don't need to do anything unless your bank contacts you directly. If the dispute wasn't intentional, reply to this email and we'll sort it out.\n\n` +
		`Thank you,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	await sendMoneyEmail(recipients, 'client dispute-created email', [
		subject,
		body,
		whiteLabel ? studioName : 'Mise Portal',
		ownerEmail
	], project.agency_id);
}

/**
 * Tell the STUDIO OWNER they WON the dispute. The invoice returns to paid;
 * the funds stay with the studio.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any }} args
 */
export async function notifyOwnerDisputeWon({ project, invoice }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Dispute won — $${amount} — ${project.project_name}`;
	const body =
		`Good news — the payment dispute on the $${amount} invoice for ${project.project_name} was decided in your favor.\n\n` +
		`The invoice is back to paid and the funds stay with you. Nothing further to do.\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner dispute-won email failed:', err);
	}
}

/**
 * Tell the STUDIO OWNER they LOST the dispute. Terminal, like a full refund:
 * the invoice is marked refunded and the files its payment released are
 * re-locked.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, relockedCount?: number }} args
 */
export async function notifyOwnerDisputeLost({ project, invoice, relockedCount = 0 }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Dispute lost — $${amount} — ${project.project_name}`;
	const body =
		`Heads up — the payment dispute on the $${amount} invoice for ${project.project_name} was decided against you. The funds have been pulled.\n\n` +
		`The invoice is marked refunded. ` +
		(relockedCount > 0
			? `${relockedCount} locked file${relockedCount === 1 ? ' was' : 's were'} re-locked automatically.\n\n`
			: `No released files were attributed to this invoice, so nothing was re-locked automatically.\n\n`) +
		`Note: files the client already downloaded cannot be un-downloaded.\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner dispute-lost email failed:', err);
	}
}

/**
 * Tell the STUDIO OWNER a refund was detected but the refund handler isn't
 * installed (migration 021 pending). The invoice still shows paid and the
 * files are still released — the studio must reconcile manually in Stripe.
 * This email must never be mistaken for a processed refund.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, refundedCents: number }} args
 */
export async function notifyOwnerRefundUnprocessed({ project, invoice, refundedCents }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const refunded = (refundedCents / 100).toFixed(2);
	const subject = `ACTION NEEDED: refund not reconciled — $${refunded} — ${project.project_name}`;
	const body =
		`A refund of $${refunded} was detected on the $${amount} invoice for ${project.project_name} (${project.client_email || 'your client'}), but it was NOT reconciled automatically — the refund-tracking update hasn't been applied to the database yet.\n\n` +
		`Right now the invoice still shows as paid and the files are still released. Please reconcile manually in Stripe (re-lock files or confirm the refund), then apply the pending database migration so future refunds process automatically.\n\n` +
		`Review it in your dashboard:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner refund-unprocessed email failed:', err);
	}
}

/** @type {Record<string, string>} */
const REFUND_NOTICE_COPY = {
	nonpaying_charge:
		'The refund was applied in Stripe to a charge that did NOT pay this invoice — for example, a duplicate charge. The invoice stays paid and its files stay released. No action is needed unless the charge that actually paid the invoice is also refunded.',
	unmatched_legacy:
		'This invoice predates payment-intent recording, so the refund could not be matched to the charge that paid it. The invoice is unchanged. Please reconcile manually in Stripe.',
	soft_state:
		'The refund moved money in Stripe, but the invoice is in a state that cannot transition to refunded, so nothing was changed automatically. Please reconcile manually in Stripe.'
};

/**
 * Owner alert for the migration-065 refund notices: the RPC recorded
 * the paper trail and changed no state; the owner hears about every
 * case where refund money moved but did not apply to the invoice.
 * @param {{ project: any, invoice: any, refundedCents: number, notice: string }} args
 */
export async function notifyOwnerRefundAttention({ project, invoice, refundedCents, notice }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const refunded = (refundedCents / 100).toFixed(2);
	const detail = REFUND_NOTICE_COPY[notice] ?? REFUND_NOTICE_COPY.soft_state;
	const subject = `Refund needs review — $${refunded} — ${project.project_name}`;
	const body =
		`A refund of $${refunded} was detected on the $${amount} invoice for ${project.project_name} (${project.client_email || 'your client'}), and it was NOT applied to the invoice.\n\n` +
		`${detail}\n\n` +
		`The full record is in the project's activity feed.\n\n` +
		`Review it in your dashboard:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner refund-attention email failed:', err);
	}
}

/** @type {Record<string, string>} */
const DISPUTE_NOTICE_COPY = {
	nonpaying_charge:
		'The dispute was filed on a charge that did NOT pay this invoice — for example, a duplicate charge. The invoice is unchanged and its files stay released. No action is needed on this invoice; respond to the dispute itself in Stripe.',
	unmatched_legacy:
		'This invoice predates payment-intent recording, so the dispute could not be matched to the charge that paid it. The invoice is unchanged. Please reconcile manually in Stripe.',
	soft_state:
		'The dispute concerns an invoice in a state that cannot transition, so nothing was changed automatically. Please reconcile manually in Stripe.'
};

/**
 * Owner alert for the migration-065 dispute notices (same contract
 * as notifyOwnerRefundAttention, for disputes).
 * @param {{ project: any, invoice: any, outcome: string, notice: string }} args
 */
export async function notifyOwnerDisputeAttention({ project, invoice, outcome, notice }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const detail = DISPUTE_NOTICE_COPY[notice] ?? DISPUTE_NOTICE_COPY.soft_state;
	const subject = `Dispute needs review — $${amount} — ${project.project_name}`;
	const body =
		`A payment dispute (${outcome}) was detected on the $${amount} invoice for ${project.project_name} (${project.client_email || 'your client'}), and it was NOT applied to the invoice.\n\n` +
		`${detail}\n\n` +
		`The full record is in the project's activity feed.\n\n` +
		`Review it in your dashboard:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner dispute-attention email failed:', err);
	}
}

/**
 * Owner alert for W4: a payment was captured in Stripe but the
 * webhook ignored the event (amount / account / milestone
 * mismatch, or an invoice that is not payable). Sent once per
 * event — the handler's namespaced claim is the send-once gate.
 * @param {{ project: any, invoice: any, reason: string, amountCents: number }} args
 */
export async function notifyOwnerIgnoredPayment({ project, invoice, reason, amountCents }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const captured = ((amountCents ?? invoice.amount_cents) / 100).toFixed(2);
	const subject = `ACTION NEEDED: payment captured but not applied — $${captured} — ${project.project_name}`;
	const body =
		`A payment of $${captured} was captured in Stripe for the $${amount} invoice on ${project.project_name} (${project.client_email || 'your client'}), but it was NOT applied to the invoice (${reason}).\n\n` +
		`Right now the invoice is unchanged and no files were released, even though the client's money moved. Please review in Stripe — the usual causes are a late fee added after checkout was quoted, a payment against the wrong invoice, or a duplicate charge that should be refunded.\n\n` +
		`The full record is in the project's activity feed.\n\n` +
		`Review it in your dashboard:\n` +
		`${portalBaseUrl()}/dashboard/${project.id}\n\n` +
		`— ${studioName} via Mise`;
	try {
		await sendEmail(ownerEmail, subject, body, 'Mise Portal');
	} catch (err) {
		console.error('owner ignored-payment email failed:', err);
	}
}
