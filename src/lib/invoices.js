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
import { releaseLockedVaultFiles } from '$lib/vaultRelease.js';
import { sendEmail } from '$lib/email.js';

/**
 * Load the agency user row with the fields invoicing needs.
 * @param {any} admin
 * @param {string} agencyId
 */
export async function getInvoiceAgency(admin, agencyId) {
	const { data, error } = await admin
		.from('users')
		.select(
			'id, email, plan, is_founding, founding_take_rate_bps, stripe_connect_account_id, stripe_connect_onboarded'
		)
		.eq('id', agencyId)
		.maybeSingle();
	if (error) throw new Error(`agency lookup failed: ${error.message}`);
	return data;
}

/**
 * Issue an invoice: snapshot the take rate, create the row as sent, notify
 * the client. The Checkout Session itself is created on demand (sessions
 * expire), via createCheckoutSession().
 *
 * @param {{ admin: any, project: any, agency: any, amountCents: number, dueAt?: string | null }} args
 */
export async function issueInvoice({ admin, project, agency, amountCents, dueAt = null }) {
	if (!agency?.stripe_connect_onboarded || !agency?.stripe_connect_account_id) {
		throw new Error('Connect Stripe before issuing invoices.');
	}
	if (!Number.isFinite(amountCents) || Math.round(amountCents) <= 0) {
		throw new Error('Invoice amount must be greater than zero.');
	}

	const takeBps = takeRateBpsForAgency(agency);
	const { data: invoice, error } = await admin
		.from('invoices')
		.insert({
			project_id: project.id,
			agency_id: agency.id,
			amount_cents: Math.round(amountCents),
			currency: 'usd',
			status: 'sent',
			take_rate_bps: takeBps,
			stripe_connected_account_id: agency.stripe_connect_account_id,
			due_at: dueAt,
			sent_at: new Date().toISOString()
		})
		.select('*')
		.single();

	if (error) throw new Error(`invoice issue failed: ${error.message}`);

	await admin.from('project_activities').insert({
		project_id: project.id,
		action_type: 'invoice_issued',
		description: `Invoice issued for $${(invoice.amount_cents / 100).toFixed(2)} — due ${dueAt ? new Date(dueAt).toLocaleDateString() : 'on receipt'}`
	});

	// Best-effort: a failed send is logged, never thrown.
	if (project.client_email) {
		try {
			await sendEmail(
				project.client_email,
				`Invoice for ${project.project_name} — $${(invoice.amount_cents / 100).toFixed(2)}`,
				`Your studio sent an invoice for ${project.project_name}.\n\n` +
					`Amount due: $${(invoice.amount_cents / 100).toFixed(2)}\n` +
					`Sign in to your portal to pay:\nhttps://miseportal.com/project/${project.id}\n`
			);
		} catch (err) {
			console.error('invoice email failed:', err);
		}
	}

	return invoice;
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
	const fee = applicationFeeFor(invoice.amount_cents, invoice.take_rate_bps);

	const session = await stripe.checkout.sessions.create(
		{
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
				metadata: { invoice_id: invoice.id, project_id: project.id }
			},
			metadata: { invoice_id: invoice.id, project_id: project.id },
			customer_email: project.client_email || undefined,
			success_url: `${origin}/project/${project.id}?invoice=paid`,
			cancel_url: `${origin}/project/${project.id}?invoice=cancelled`
		},
		{ stripeAccount: invoice.stripe_connected_account_id }
	);

	const { error } = await admin
		.from('invoices')
		.update({ stripe_checkout_session_id: session.id })
		.eq('id', invoice.id);
	if (error) console.error('invoice session id save failed:', error);

	return session.url;
}

/**
 * Apply a verified payment to an invoice: flip to paid (once), release the
 * project's locked vault files, log the trail. Idempotent — a second call
 * for the same invoice is a no-op.
 *
 * @param {{ admin: any, invoice: any, project: any, paymentIntentId?: string | null, applicationFeeCents?: number | null }} args
 * @returns {Promise<{ alreadyPaid: boolean, releasedCount: number }>}
 */
export async function applyInvoicePayment({
	admin,
	invoice,
	project,
	paymentIntentId = null,
	applicationFeeCents = null
}) {
	if (invoice.status === 'paid') return { alreadyPaid: true, releasedCount: 0 };
	if (!canTransitionInvoice(invoice.status, 'paid')) {
		throw new Error(`Cannot mark invoice paid from status '${invoice.status}'.`);
	}

	const { data: updated, error } = await admin
		.from('invoices')
		.update({
			status: 'paid',
			paid_at: new Date().toISOString(),
			stripe_payment_intent_id: paymentIntentId,
			application_fee_cents: applicationFeeCents
		})
		.eq('id', invoice.id)
		.neq('status', 'paid')
		.select('*')
		.maybeSingle();

	if (error) throw new Error(`invoice mark-paid failed: ${error.message}`);
	// Lost a race with another worker that already marked it paid.
	if (!updated) return { alreadyPaid: true, releasedCount: 0 };

	await admin.from('project_activities').insert({
		project_id: project.id,
		action_type: 'invoice_paid',
		description: `Invoice paid — $${(invoice.amount_cents / 100).toFixed(2)}. Releasing locked files.`
	});

	const { releasedCount } = await releaseLockedVaultFiles({
		project,
		releasedBy: null,
		reason: `Invoice paid ($${(invoice.amount_cents / 100).toFixed(2)}) — released ${project.project_name} finals automatically`
	});

	return { alreadyPaid: false, releasedCount };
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
