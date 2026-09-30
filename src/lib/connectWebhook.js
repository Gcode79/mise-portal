// src/lib/connectWebhook.js
//
// Pure decision logic for the Connect webhook's checkout.session.completed
// handler. No I/O, no Stripe, no Supabase — fully unit-testable.
//
// The route (+server.js) verifies the signature, loads the invoice, and does
// the database work; this module decides what a VERIFIED payload means:
// apply the payment, treat it as an already-handled no-op, or deliberately
// ignore it (logged, answered 200, nothing claimed).

/**
 * @typedef {object} CheckoutSessionLike
 * @property {{ invoice_id?: string | null, project_id?: string | null, milestone_id?: string | null } | null | undefined} [metadata]
 * @property {number | null | undefined} [amount_total]
 */

/**
 * @typedef {object} InvoiceLike
 * @property {string} id
 * @property {string} project_id
 * @property {string} status
 * @property {number} amount_cents
 * @property {string | null | undefined} [stripe_connected_account_id]
 * @property {string | null | undefined} [milestone_id]
 */

/**
 * @typedef {{ action: 'apply' } | { action: 'noop', reason: string } | { action: 'ignore', reason: string }} Classification
 */

/**
 * Classify a verified checkout.session.completed event.
 *
 * @param {{ session: CheckoutSessionLike, eventAccount: string | null, invoice: InvoiceLike | null }} args
 * @returns {Classification}
 */
export function classifyCheckoutEvent({ session, eventAccount, invoice }) {
	const invoiceId = session?.metadata?.invoice_id ?? null;
	const projectId = session?.metadata?.project_id ?? null;
	if (!invoiceId || !projectId) return { action: 'ignore', reason: 'missing invoice metadata' };
	if (!invoice) return { action: 'ignore', reason: 'invoice not found' };

	// When the session carries a milestone id it must match the invoice row.
	// A mismatch means stale or tampered metadata — never release on it.
	// (Sessions issued before milestone metadata existed carry none, so the
	// check only fires when the session actually claims a milestone.)
	const mdMilestone = session?.metadata?.milestone_id ?? null;
	if (mdMilestone && mdMilestone !== (invoice.milestone_id ?? null)) {
		return { action: 'ignore', reason: 'milestone mismatch' };
	}

	// The event must come from the account the invoice was issued against.
	// A cross-account event can never mark an invoice paid.
	if (eventAccount && invoice.stripe_connected_account_id !== eventAccount) {
		return { action: 'ignore', reason: 'account mismatch' };
	}

	// The paid amount must equal the invoice. No underpay-into-release.
	if (session.amount_total !== invoice.amount_cents) {
		return { action: 'ignore', reason: 'amount mismatch' };
	}

	if (invoice.status === 'paid') return { action: 'noop', reason: 'already paid' };
	if (!['sent', 'overdue'].includes(invoice.status)) {
		return { action: 'ignore', reason: `invoice not payable from '${invoice.status}'` };
	}

	return { action: 'apply' };
}
