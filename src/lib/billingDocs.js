// src/lib/billingDocs.js
//
// Pure shaping for the studio Billing panel (Wave 3 item 2): the
// studio's subscription relationship with Mise — Mise-issued invoices
// and the payment method on file — turned from Stripe's shapes into
// render-ready rows, so the math and labels are testable and the
// panel is a thin render.
//
// This is the Billing side of the Billing/Payouts split: what the
// studio pays MISE. Client money (Connect payouts) never appears
// here — that is the Payouts side, shaped by src/lib/payouts.js.

import { formatCents, formatBillingDate } from './planChange.js';

/**
 * @param {any[]} invoices Stripe invoice list (newest first, as the API returns)
 * @param {string} [timeZone] zone for the date labels (Billing panel: the studio's local zone; default UTC)
 * @returns {Array<{ id: string, label: string, amountLabel: string, statusLabel: string, hostedUrl: string | null }>}
 */
export function shapeBillingInvoices(invoices, timeZone = 'UTC') {
	return (invoices ?? []).map((inv) => {
		const cents = inv.amount_paid > 0 ? inv.amount_paid : (inv.amount_due ?? 0);
		return {
			id: inv.id,
			label: (inv.created ? formatBillingDate(inv.created, timeZone) : null) ?? 'Invoice',
			amountLabel: formatCents(cents),
			statusLabel: inv.status ?? 'unknown',
			hostedUrl: inv.hosted_invoice_url ?? null
		};
	});
}

/**
 * The DEFAULT payment method reference across the given Stripe
 * objects, in argument order: a customer's invoice-settings default
 * first, then a subscription's own default. A reference is either an
 * id string or an already-expanded payment-method object; the caller
 * resolves ids. (W3-2 walk Finding 1, 2026-10-31: the panel listed
 * the customer's cards and read empty while a default method sat
 * attached on the record — the panel must read the DEFAULT, not
 * whatever a list happens to return.)
 * @param {...any} sources Stripe customer / subscription objects
 * @returns {any} the default payment method reference, or null
 */
export function defaultPaymentMethodRef(...sources) {
	for (const s of sources) {
		const ref = s?.invoice_settings?.default_payment_method ?? s?.default_payment_method ?? null;
		if (ref) return ref;
	}
	return null;
}

/**
 * @param {any} pm Stripe payment method object (card expected), or a direct card source
 * @returns {{ brandLabel: string, last4: string, expLabel: string } | null}
 */
export function shapePaymentMethod(pm) {
	if (!pm) return null;
	const card = pm.card ?? (pm.object === 'card' || pm.brand || pm.last4 ? pm : null);
	if (!card) return { brandLabel: pm.type ?? 'Payment method', last4: '', expLabel: '' };
	const brand = String(card.brand ?? 'card');
	return {
		brandLabel: brand.charAt(0).toUpperCase() + brand.slice(1),
		last4: card.last4 ?? '',
		expLabel: card.exp_month && card.exp_year ? `Expires ${card.exp_month}/${card.exp_year}` : ''
	};
}
