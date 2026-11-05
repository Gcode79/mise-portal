// src/lib/connectWebhook.js
//
// Pure decision logic for the Connect webhook's checkout.session.completed
// handler. No I/O, no Stripe, no Supabase — fully unit-testable.
// (isFeeRacePayment is imported from billing.js: also pure, and the
// single source for the fee-race shape the RPC's waiver checks.)
//
// The route (+server.js) verifies the signature, loads the invoice, and does
// the database work; this module decides what a VERIFIED payload means:
// apply the payment, treat it as an already-handled no-op, or deliberately
// ignore it (logged, answered 200, nothing claimed).

import { isFeeRacePayment } from './billing.js';

/**
 * @typedef {object} CheckoutSessionLike
 * @property {{ invoice_id?: string | null, project_id?: string | null, milestone_id?: string | null } | null | undefined} [metadata]
 * @property {number | null | undefined} [amount_total]
 * @property {string | null | undefined} [payment_status]
 */

/**
 * @typedef {object} PaymentIntentLike
 * @property {{ invoice_id?: string | null, project_id?: string | null } | null | undefined} [metadata]
 * @property {number | null | undefined} [amount_received]
 * @property {string | null | undefined} [status]
 */

/**
 * @typedef {object} InvoiceLike
 * @property {string} id
 * @property {string} project_id
 * @property {string} status
 * @property {number} amount_cents
 * @property {number | null | undefined} [late_fee_cents]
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

	// Only a PAID completion applies money. A completed session whose payment
	// is still processing (async method: bank transfer, etc.) must never mark
	// the invoice paid or release files — checkout.session.async_payment_succeeded
	// is the settlement signal for those, handled by classifyAsyncPaymentEvent.
	if (session.payment_status !== 'paid') return { action: 'ignore', reason: 'session not paid' };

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
	// ONE exception, the exact fee-race shape (W1): the dunning sweep
	// added a late fee after the session was quoted, so the client
	// paid the pre-fee total. That event must APPLY — the payment RPC
	// waives the fee inside its own transaction (migration 066).
	// Anything else that is not the exact shape still ignores.
	if (
		session.amount_total !== invoice.amount_cents &&
		!isFeeRacePayment({
			paidCents: session.amount_total,
			amountCents: invoice.amount_cents,
			lateFeeCents: invoice.late_fee_cents ?? 0
		})
	) {
		return { action: 'ignore', reason: 'amount mismatch' };
	}

	if (invoice.status === 'paid') return { action: 'noop', reason: 'already paid' };
	if (!['sent', 'overdue'].includes(invoice.status)) {
		return { action: 'ignore', reason: `invoice not payable from '${invoice.status}'` };
	}

	return { action: 'apply' };
}

/**
 * Classify a verified checkout.session.async_payment_succeeded /
 * checkout.session.async_payment_failed event.
 *
 * Async payment methods (bank transfers, etc.) settle after the session
 * completes: completed arrives unpaid, and only the async event tells us the
 * outcome. Succeeded applies like a paid completion; failed is a terminal
 * no-op for the money loop (recorded by the caller as an abandoned payment).
 *
 * @param {{ session: CheckoutSessionLike, eventAccount: string | null, invoice: InvoiceLike | null, succeeded: boolean }} args
 * @returns {Classification}
 */
export function classifyAsyncPaymentEvent({ session, eventAccount, invoice, succeeded }) {
	if (!succeeded) return { action: 'noop', reason: 'async payment failed' };
	return classifyCheckoutEvent({ session: { ...session, payment_status: 'paid' }, eventAccount, invoice });
}

/**
 * Classify a verified payment_intent.succeeded event.
 *
 * Defense in depth: if checkout.session.completed was never delivered (the
 * Connect endpoint's event subscriptions are Joshua's Dashboard surface),
 * the succeeded Payment Intent still carries the invoice metadata and can
 * apply the payment atomically. The RPC's event claim makes this safe to
 * run alongside the session handler — whichever arrives second finds the
 * invoice already paid and becomes a no-op.
 *
 * @param {{ paymentIntent: PaymentIntentLike, eventAccount: string | null, invoice: InvoiceLike | null }} args
 * @returns {Classification}
 */
export function classifyPaymentIntentEvent({ paymentIntent, eventAccount, invoice }) {
	const invoiceId = paymentIntent?.metadata?.invoice_id ?? null;
	const projectId = paymentIntent?.metadata?.project_id ?? null;
	if (!invoiceId || !projectId) return { action: 'ignore', reason: 'missing invoice metadata' };
	if (!invoice) return { action: 'ignore', reason: 'invoice not found' };
	if (paymentIntent.status !== 'succeeded') return { action: 'ignore', reason: 'payment intent not succeeded' };

	// The event must come from the account the invoice was issued against.
	if (eventAccount && invoice.stripe_connected_account_id !== eventAccount) {
		return { action: 'ignore', reason: 'account mismatch' };
	}

	// The received amount must equal the invoice. No underpay-into-release.
	// The exact fee-race shape applies instead (see classifyCheckoutEvent).
	if (
		paymentIntent.amount_received !== invoice.amount_cents &&
		!isFeeRacePayment({
			paidCents: paymentIntent.amount_received,
			amountCents: invoice.amount_cents,
			lateFeeCents: invoice.late_fee_cents ?? 0
		})
	) {
		return { action: 'ignore', reason: 'amount mismatch' };
	}

	if (invoice.status === 'paid') return { action: 'noop', reason: 'already paid' };
	if (!['sent', 'overdue'].includes(invoice.status)) {
		return { action: 'ignore', reason: `invoice not payable from '${invoice.status}'` };
	}

	return { action: 'apply' };
}
