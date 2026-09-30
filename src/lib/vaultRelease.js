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
 * @param {any} project @param {string[]} fileNames
 */
export async function notifyClient(project, fileNames) {
	if (!project.client_email || fileNames.length === 0) return;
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
	try {
		await sendEmail(project.client_email, subject, body, whiteLabel ? studioName : 'Mise Portal', ownerEmail);
	} catch (err) {
		console.error('vault release email failed:', err);
	}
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
 * @param {{ project: any, invoice: any, milestoneTitle?: string | null, releasedCount?: number }} args
 */
export async function sendPaymentReceipt({ project, invoice, milestoneTitle = null, releasedCount = 0 }) {
	if (!project?.client_email) return;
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
	try {
		await sendEmail(project.client_email, subject, body, whiteLabel ? studioName : 'Mise Portal', ownerEmail);
	} catch (err) {
		console.error('payment receipt email failed:', err);
	}
}

/**
 * Tell the STUDIO OWNER a client paid. Money should never arrive silently.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, releasedCount?: number }} args
 */
export async function notifyOwnerPayment({ project, invoice, releasedCount = 0 }) {
	const admin = getAdminClient();
	const { studioName, ownerEmail } = await agencyBrand(admin, project.agency_id);
	if (!ownerEmail) return;
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment received — $${amount} for ${project.project_name}`;
	const body =
		`Good news — ${project.client_email || 'your client'} just paid $${amount} for ${project.project_name}.\n\n` +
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
 * @param {{ project: any, invoice: any }} args
 */
export async function notifyClientVoidPayment({ project, invoice }) {
	if (!project?.client_email) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment received — ${project.project_name} (voided invoice)`;
	const body =
		`Hello,\n\n${studioName} received your payment of $${amount} for ${project.project_name}, but the invoice it was for had already been voided.\n\n` +
		`No files were released against this payment. ${studioName} will review and issue a refund if appropriate — you don't need to do anything.\n\n` +
		`Thank you,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	try {
		await sendEmail(project.client_email, subject, body, whiteLabel ? studioName : 'Mise Portal', ownerEmail);
	} catch (err) {
		console.error('client void-payment email failed:', err);
	}
}

/**
 * Tell the CLIENT they were charged twice for the same invoice.
 * The studio gets its own alert via notifyOwnerDuplicatePayment; the person
 * who was actually double-charged must hear it directly too.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any }} args
 */
export async function notifyClientDuplicatePayment({ project, invoice }) {
	if (!project?.client_email) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Duplicate payment — $${amount} — ${project.project_name}`;
	const body =
		`Hello,\n\n${studioName} received two payments of $${amount} for ${project.project_name}. The invoice is marked paid and your files are released.\n\n` +
		`We're reviewing the duplicate charge and will refund the extra payment if appropriate — you don't need to do anything.\n\n` +
		`Thank you,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	try {
		await sendEmail(project.client_email, subject, body, whiteLabel ? studioName : 'Mise Portal', ownerEmail);
	} catch (err) {
		console.error('client duplicate-payment email failed:', err);
	}
}

/**
 * Tell the CLIENT their payment attempt failed, with a safe retry path.
 * The invoice stays open and payable — this is a notice, not a state change.
 * Best-effort: logged, never thrown.
 * @param {{ project: any, invoice: any, reason?: string | null }} args
 */
export async function notifyClientPaymentFailed({ project, invoice }) {
	if (!project?.client_email) return;
	const admin = getAdminClient();
	const { studioName, whiteLabel, ownerEmail } = await agencyBrand(admin, project.agency_id);
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const subject = `Payment didn't go through — ${project.project_name} ($${amount})`;
	// Deliberately no processor failure detail: the raw Stripe message is
	// owner-facing (see notifyOwnerPaymentFailed). The client gets plain,
	// actionable copy.
	const body =
		`Hello,\n\nYour payment of $${amount} for ${project.project_name} didn't go through.\n\nYou haven't been charged. The invoice is still open — try again from your portal, where your files unlock automatically on payment:\n` +
		`${portalBaseUrl()}/project/${project.id}?tab=invoices\n\n` +
		`Thank you,\n${studioName}` +
		(whiteLabel ? '' : '\nPowered by Mise');
	try {
		await sendEmail(project.client_email, subject, body, whiteLabel ? studioName : 'Mise Portal', ownerEmail);
	} catch (err) {
		console.error('client payment-failed email failed:', err);
	}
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
