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
import { takeRateBpsForAgency, applicationFeeFor } from '$lib/billing.js';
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
			'id, email, plan, is_founding, founding_take_rate_bps, stripe_connect_account_id, stripe_connect_onboarded, studio_name, hide_mise_branding'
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
	if (project.client_email) {
		try {
			const studioName = agency.studio_name || 'Your studio';
			// White-label: the toggle only takes effect on the White-Label
			// plan - enforced here, mirroring the client portal.
			const whiteLabel = agency.hide_mise_branding === true && agency.plan === 'whitelabel';
			const amount = (invoice.amount_cents / 100).toFixed(2);
			await sendEmail(
				project.client_email,
				`${studioName} — invoice for ${project.project_name}`,
				`Hello,\n\n${studioName} has prepared your invoice for ${project.project_name}.\n\n` +
					`Amount due: $${amount}\n` +
					(milestoneTitle ? `Milestone: ${milestoneTitle}\n` : '') +
					`${dueAt ? `Due: ${new Date(dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}\n` : ''}\n` +
					`You can review and pay securely through your client portal:\n` +
					`https://miseportal.com/project/${project.id}\n\n` +
					(milestoneTitle
						? `This invoice covers the milestone "${milestoneTitle}". Once your payment is complete, the locked files for that milestone will be released to you automatically.\n\n`
						: `Once your payment is complete, any locked files for this project that aren't assigned to a milestone will be released to you automatically.\n\n`) +
					`Thank you,\n${studioName}` +
					(whiteLabel ? '' : '\nPowered by Mise'),
				whiteLabel ? studioName : 'Mise Portal'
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
		success_url: `${origin}/project/${project.id}?invoice=paid`,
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
