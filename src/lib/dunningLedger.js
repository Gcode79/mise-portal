import { errorText } from './log.js';
// src/lib/dunningLedger.js
//
// The write side of the W2-2 dunning ledger (migration 061). The
// Stripe webhook handler calls these as it processes PLATFORM events
// (B4 stream 1 — studios failing to pay Mise); the read model in
// dunning.js renders them on /admin/dunning.
//
// Fail-soft by design: a ledger write must never break the money
// path it observes. The handler's own guarded flips keep their
// fail-hard semantics; a failed ledger write logs and the webhook
// result stands. Writes are upserts on stripe_event_id with
// duplicates ignored, so a redelivery never double-counts.

/**
 * Map an invoice.payment_failed / invoice.payment_succeeded event to
 * a ledger row. Pure — the caller resolves the agency and (for
 * failures) the decline code, which needs a PaymentIntent retrieve.
 * @param {any} event Stripe event
 * @param {{ agencyId: string, declineCode?: string | null }} resolved
 * @returns {Record<string, any>}
 */
export function dunningRowFromInvoiceEvent(event, { agencyId, declineCode = null }) {
	const invoice = event?.data?.object ?? {};
	const succeeded = event?.type === 'invoice.payment_succeeded';
	return {
		stripe_event_id: event?.id,
		event_type: event?.type,
		agency_id: agencyId,
		customer_id: typeof invoice.customer === 'string' ? invoice.customer : (invoice.customer?.id ?? null),
		invoice_id: invoice.id ?? null,
		subscription_id: typeof invoice.subscription === 'string' ? invoice.subscription : (invoice.subscription?.id ?? null),
		amount_cents: (succeeded ? invoice.amount_paid : invoice.amount_due) ?? null,
		currency: invoice.currency ?? null,
		attempt_count: invoice.attempt_count ?? null,
		next_attempt_at: invoice.next_payment_attempt
			? new Date(invoice.next_payment_attempt * 1000).toISOString()
			: null,
		decline_code: succeeded ? null : declineCode,
		event_created_at: event?.created ? new Date(event.created * 1000).toISOString() : new Date().toISOString()
	};
}

/**
 * Map a charge.dispute.created / charge.dispute.closed event to a
 * ledger row. event.data.object is the Dispute itself.
 * @param {any} event Stripe event
 * @param {{ agencyId: string | null, customerId?: string | null }} resolved
 * @returns {Record<string, any>}
 */
export function dunningRowFromDisputeEvent(event, { agencyId, customerId = null }) {
	const dispute = event?.data?.object ?? {};
	return {
		stripe_event_id: event?.id,
		event_type: event?.type,
		agency_id: agencyId,
		customer_id: customerId,
		amount_cents: dispute.amount ?? null,
		currency: dispute.currency ?? null,
		dispute_id: dispute.id ?? null,
		dispute_status: dispute.status ?? null,
		dispute_due_by: dispute.evidence_details?.due_by
			? new Date(dispute.evidence_details.due_by * 1000).toISOString()
			: null,
		event_created_at: event?.created ? new Date(event.created * 1000).toISOString() : new Date().toISOString()
	};
}

/**
 * Write one ledger row, ignoring a redelivery of the same event.
 * @param {any} admin service_role client
 * @param {Record<string, any>} row
 * @returns {Promise<boolean>} true when the write landed
 */
export async function recordDunningEvent(admin, row) {
	try {
		const { error } = await admin
			.from('platform_dunning_events')
			.upsert(row, { onConflict: 'stripe_event_id', ignoreDuplicates: true });
		if (error) {
			console.error('dunning ledger write failed:', errorText(error));
			return false;
		}
		return true;
	} catch (e) {
		console.error('dunning ledger write failed:', errorText(e));
		return false;
	}
}
