// src/lib/moneyRecipients.js
//
// Pure recipient-list logic for money emails. Zero imports — safe to use
// from any server module and from unit tests (no $app/server chain).
//
// Magic-invite members can now pay invoices, and project.client_email may be
// a different person (or empty). The money emails (payment receipt, release
// notice, void/duplicate/failure/refund/dispute) must reach the ACTUAL
// payer, not just client_email. Callers send one email PER address (no CC)
// so neither party sees the other's email.

/**
 * Money-email recipients: the project's client_email AND the actual payer,
 * deduped case-insensitively. client_email keeps its seat so existing
 * behavior never regresses.
 * @param {any} project
 * @param {string | null | undefined} payerEmail
 * @returns {string[]}
 */
export function moneyEmailRecipients(project, payerEmail) {
	const out = [];
	const seen = new Set();
	for (const raw of [project?.client_email, payerEmail]) {
		const addr = (raw || '').trim();
		const key = addr.toLowerCase();
		if (addr && !seen.has(key)) {
			seen.add(key);
			out.push(addr);
		}
	}
	return out;
}

/**
 * Authoritative payer email for a Stripe object (checkout session, payment
 * intent, charge), i.e. the payment that actually happened — rather than
 * the stored `invoices.paid_by_email` column. `createCheckoutSession`
 * overwrites that column on EVERY session creation, so two near-simultaneous
 * checkout initiations on one invoice make the column last-writer-wins: the
 * first payer to complete would have their receipt misaddressed to the
 * second initiator. The Stripe object is per-payment and immune to that race.
 *
 * Preference order: what the payer typed at checkout
 * (`customer_details.email`), then what was passed at session creation
 * (`customer_email`), then the payment-intent/charge receipt and billing
 * emails. Returns null when the object carries no payer email — callers fall
 * back to `invoice.paid_by_email ?? null`, and `moneyEmailRecipients`
 * always keeps `project.client_email` in the list regardless.
 *
 * @param {any} obj Stripe API object (NOT the webhook event — see eventPayerEmail)
 * @returns {string | null}
 */
export function payerEmailFromStripeObject(obj) {
	const o = obj ?? {};
	const email =
		o.customer_details?.email ||
		o.customer_email ||
		o.receipt_email ||
		o.billing_details?.email ||
		null;
	return typeof email === 'string' && email.trim() ? email.trim() : null;
}

/**
 * `payerEmailFromStripeObject` applied to a webhook event's data object.
 * @param {any} event Stripe event (the webhook's `event`)
 * @returns {string | null}
 */
export function eventPayerEmail(event) {
	return payerEmailFromStripeObject(event?.data?.object);
}
