// src/lib/invoices.js
//
// SERVER-ONLY. Invoice lifecycle: issue -> pay -> release.
//
// The studio issues an invoice against a project. The client pays through a
// Stripe Checkout Session created as a DIRECT CHARGE on the studio's Connect
// account, with the platform take baked in as application_fee_amount. A
// verified webhook (see api/webhooks/stripe-connect) flips the invoice to
// paid and releases the project's locked vault files through the single
// release path in $lib/vaultRelease.js.
//
// Never import from client code: this module reaches the service_role client
// and the platform Stripe secret.
import { platformStripe } from '$lib/connect.js';
import { takeRateBpsForAgency, applicationFeeFor, canTransitionInvoice } from '$lib/billing.js';
import { sendEmail, portalBaseUrl, buildInvoiceEmail, sendInvoiceEmail } from '$lib/email.js';

/**
 * Load the agency user row with the fields invoicing needs.
 * @param {any} admin
 * @param {string} agencyId
 */
export async function getInvoiceAgency(admin, agencyId) {
	const { data, error } = await admin
		.from('users')
		.select(
			'id, email, plan, is_founding, founding_take_rate_bps, stripe_connect_account_id, stripe_connect_onboarded, studio_name, hide_mise_branding'
		)
		.eq('id', agencyId)
		.maybeSingle();
	if (error) throw new Error(`agency lookup failed: ${error.message}`);
	return data;
}

/**
 * Count the vault files an invoice would release on payment. Mirrors the
 * release predicate in apply_invoice_payment() (migration 019): vault,
 * locked, not trashed, milestone-scoped. Keeps the invoice email's release
 * promise honest — zero files, zero promise.
 * @returns {Promise<number | null>} the count, or null when it could not be read
 */
async function countReleasableFiles(admin, projectId, milestoneId) {
	let q = admin
		.from('project_files')
		.select('id', { count: 'exact', head: true })
		.eq('project_id', projectId)
		.eq('is_vault', true)
		.is('released_at', null)
		.is('deleted_at', null);
	q = milestoneId ? q.eq('milestone_id', milestoneId) : q.is('milestone_id', null);
	const { count, error } = await q;
	if (error) {
		console.error('releasable file count failed:', error.message);
		return null;
	}
	return count ?? 0;
}

/**
 * Issue an invoice: snapshot the take rate, create the row as sent, notify
 * the client. The Checkout Session itself is created on demand (sessions
 * expire), via createCheckoutSession().
 *
 * @param {{ admin: any, project: any, agency: any, amountCents: number, dueAt?: string | null, milestoneId?: string | null }} args
 */
export async function issueInvoice({ admin, project, agency, amountCents, dueAt = null, milestoneId = null }) {
	if (!agency?.stripe_connect_onboarded || !agency?.stripe_connect_account_id) {
		throw new Error('Connect Stripe before issuing invoices.');
	}
	if (!Number.isFinite(amountCents) || Math.round(amountCents) <= 0) {
		throw new Error('Invoice amount must be greater than zero.');
	}

	// Milestone-gated invoice: the milestone must belong to this project and
	// must not already be paid. Paying this invoice releases ONLY the
	// milestone's files - a general invoice never touches milestone files.
	let milestoneTitle = null;
	if (milestoneId) {
		const { data: ms, error: msError } = await admin
			.from('project_milestones')
			.select('id, title, paid_at, project_id')
			.eq('id', milestoneId)
			.eq('project_id', project.id)
			.maybeSingle();
		if (msError || !ms) throw new Error('Milestone not found on this project.');
		if (ms.paid_at) throw new Error(`Milestone "${ms.title}" is already paid.`);
		milestoneTitle = ms.title;
	}

	const takeBps = takeRateBpsForAgency(agency);
	// milestone_id only exists once migration 014 is applied — including the
	// key against a pre-014 database breaks every invoice insert, so it is
	// only sent when this is actually a milestone invoice.
	const row = {
		project_id: project.id,
		agency_id: agency.id,
		amount_cents: Math.round(amountCents),
		currency: 'usd',
		status: 'sent',
		take_rate_bps: takeBps,
		stripe_connected_account_id: agency.stripe_connect_account_id,
		due_at: dueAt,
		sent_at: new Date().toISOString()
	};
	if (milestoneId) row.milestone_id = milestoneId;
	const { data: invoice, error } = await admin
		.from('invoices')
		.insert(row)
		.select('*')
		.single();

	if (error) throw new Error(`invoice issue failed: ${error.message}`);

	await admin.from('project_activities').insert({
		project_id: project.id,
		action_type: 'invoice_issued',
		description:
			`Invoice issued for $${(invoice.amount_cents / 100).toFixed(2)} — due ${dueAt ? new Date(dueAt).toLocaleDateString() : 'on receipt'}` +
			(milestoneTitle ? ` (milestone: ${milestoneTitle} — paying releases its files)` : '')
	});

	// Best-effort: a failed send is logged, never thrown.
	const releasableCount = await countReleasableFiles(admin, project.id, milestoneId);
	await sendInvoiceEmail({ project, agency, invoice, milestoneTitle, releasableCount });

	return invoice;
}

/**
 * Re-send an existing invoice email (bounced/lost mail). Only live
 * invoices (sent/overdue) can be resent; paid/voided ones are history.
 * @param {{ admin: any, invoiceId: string, projectId: string }} args
 */
export async function resendInvoice({ admin, invoiceId, projectId }) {
	const invoice = await getProjectInvoice(admin, invoiceId, projectId);
	if (!invoice) throw new Error('Invoice not found on this project.');
	if (!['sent', 'overdue'].includes(invoice.status)) {
		throw new Error(`Only sent or overdue invoices can be resent (this one is ${invoice.status}).`);
	}
	const { data: project } = await admin
		.from('projects')
		.select('id, project_name, client_email, agency_id')
		.eq('id', projectId)
		.maybeSingle();
	if (!project) throw new Error('Project not found.');
	const agency = await getInvoiceAgency(admin, project.agency_id);

	let milestoneTitle = null;
	if (invoice.milestone_id) {
		const { data: ms } = await admin
			.from('project_milestones')
			.select('title')
			.eq('id', invoice.milestone_id)
			.maybeSingle();
		milestoneTitle = ms?.title ?? null;
	}

	const releasableCount = await countReleasableFiles(admin, projectId, invoice.milestone_id);
	await sendInvoiceEmail({ project, agency, invoice, milestoneTitle, releasableCount });

	await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: 'invoice_resent',
		description: `Re-sent the $${(invoice.amount_cents / 100).toFixed(2)} invoice email to the client`
	});

	return invoice;
}

/**
 * Void a live invoice (sent/overdue). Paid is terminal — money moved, so
 * there is no un-pay; the state machine enforces it. The client is told the
 * invoice was voided so they never pay a dead link.
 * @param {{ admin: any, invoiceId: string, projectId: string }} args
 */
export async function voidInvoice({ admin, invoiceId, projectId }) {
	const invoice = await getProjectInvoice(admin, invoiceId, projectId);
	if (!invoice) throw new Error('Invoice not found on this project.');
	if (!canTransitionInvoice(invoice.status, 'void')) {
		throw new Error(`A ${invoice.status} invoice cannot be voided.`);
	}

	const { error } = await admin
		.from('invoices')
		.update({ status: 'void' })
		.eq('id', invoiceId)
		.eq('project_id', projectId)
		.in('status', ['sent', 'overdue']);
	if (error) throw new Error(`invoice void failed: ${error.message}`);

	// Expire the open Checkout session so the voided invoice can't be paid
	// after the fact. A client with the Stripe tab still open lands on a
	// "session expired" page instead of completing a charge against a dead
	// invoice. Best-effort: the void itself must never fail on this.
	if (invoice.stripe_checkout_session_id) {
		try {
			await platformStripe().checkout.sessions.expire(invoice.stripe_checkout_session_id);
		} catch (err) {
			console.error('void: checkout session expire failed:', err?.message ?? err);
		}
	}

	await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: 'invoice_voided',
		description: `Voided the $${(invoice.amount_cents / 100).toFixed(2)} invoice — it can no longer be paid`
	});

	// Tell the client so a stale email never turns into a mistaken payment.
	const { data: project } = await admin
		.from('projects')
		.select('id, project_name, client_email, agency_id')
		.eq('id', projectId)
		.maybeSingle();
	if (project?.client_email) {
		const agency = await getInvoiceAgency(admin, project.agency_id);
		const studioName = agency?.studio_name || 'Your studio';
		const whiteLabel = agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
		const amount = (invoice.amount_cents / 100).toFixed(2);
		try {
			await sendEmail(
				project.client_email,
				`${studioName} — invoice voided for ${project.project_name}`,
				`Hello,\n\n${studioName} has voided your $${amount} invoice for ${project.project_name}` +
					(invoice.milestone_id ? ' (milestone invoice)' : '') +
					`. It can no longer be paid — please disregard the earlier email.\n\n` +
					`If a corrected invoice is needed, ${studioName} will send a new one.\n\n` +
					`Thank you,\n${studioName}` +
					(whiteLabel ? '' : '\nPowered by Mise'),
				whiteLabel ? studioName : 'Mise Portal'
			);
		} catch (err) {
			console.error('invoice void email failed:', err);
		}
	}

	return { ...invoice, status: 'void' };
}

/**
 * Create a fresh Checkout Session for a sent/overdue invoice and record the
 * session id. Direct charge on the studio's Connect account; the platform
 * take rides along as application_fee_amount.
 *
 * @param {{ admin: any, invoice: any, project: any, origin: string }} args
 * @returns {Promise<string | null>} the Checkout URL (null when Stripe gives none)
 */
export async function createCheckoutSession({ admin, invoice, project, origin }) {
	if (!['sent', 'overdue'].includes(invoice.status)) {
		throw new Error(`Invoice is ${invoice.status}; only sent or overdue invoices can be paid.`);
	}
	if (!invoice.stripe_connected_account_id) {
		throw new Error('Invoice has no connected account.');
	}

	const stripe = platformStripe();

	// Idempotency: a payment may already be in flight (the client clicked Pay,
	// went to Stripe, and came back before the webhook landed). Re-present the
	// still-open session instead of minting a second one — a second session is
	// a second real charge for the same invoice. A completed or expired stored
	// session falls through to a fresh one below.
	if (invoice.stripe_checkout_session_id) {
		try {
			const existing = await stripe.checkout.sessions.retrieve(invoice.stripe_checkout_session_id);
			if (existing.status === 'open' && existing.url) {
				return existing.url;
			}
		} catch (err) {
			console.error('in-flight checkout session lookup failed; minting fresh:', err);
		}
	}

	const fee = applicationFeeFor(invoice.amount_cents, invoice.take_rate_bps);

	// Milestone context rides along for webhook cross-checks and debugging;
	// the RPC re-reads the authoritative milestone_id from the invoice row.
	const md = { invoice_id: invoice.id, project_id: project.id };
	if (invoice.milestone_id) md.milestone_id = invoice.milestone_id;

	// Destination charge: the session is created on the PLATFORM account and
	// the studio's connected account receives the funds via transfer_data.
	// Direct charges (stripeAccount) are blocked by Stripe for new platforms.
	const session = await stripe.checkout.sessions.create({
		mode: 'payment',
		line_items: [
			{
				price_data: {
					currency: invoice.currency || 'usd',
					product_data: { name: `Invoice — ${project.project_name}` },
					unit_amount: invoice.amount_cents
				},
				quantity: 1
			}
		],
		payment_intent_data: {
			application_fee_amount: fee,
			transfer_data: { destination: invoice.stripe_connected_account_id },
			metadata: { ...md }
		},
		metadata: { ...md },
		customer_email: project.client_email || undefined,
		// The invoice id rides along so the post-return poll can verify THIS
		// invoice specifically, not just "any recent payment on the project".
		success_url: `${origin}/project/${project.id}?invoice=paid&invoice_id=${invoice.id}`,
		cancel_url: `${origin}/project/${project.id}?invoice=cancelled`
	});

	const { error } = await admin
		.from('invoices')
		.update({ stripe_checkout_session_id: session.id })
		.eq('id', invoice.id);
	if (error) console.error('invoice session id save failed:', error);

	return session.url;
}

/**
 * Load an invoice by id, scoped to a project (tenant guard).
 * @param {any} admin
 * @param {string} invoiceId
 * @param {string} projectId
 */
export async function getProjectInvoice(admin, invoiceId, projectId) {
	const { data, error } = await admin
		.from('invoices')
		.select('*')
		.eq('id', invoiceId)
		.eq('project_id', projectId)
		.maybeSingle();
	if (error) throw new Error(`invoice lookup failed: ${error.message}`);
	return data;
}
