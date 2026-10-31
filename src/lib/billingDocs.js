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
 * @returns {Array<{ id: string, label: string, amountLabel: string, statusLabel: string, hostedUrl: string | null }>}
 */
export function shapeBillingInvoices(invoices) {
	return (invoices ?? []).map((inv) => {
		const cents = inv.amount_paid > 0 ? inv.amount_paid : (inv.amount_due ?? 0);
		return {
			id: inv.id,
			label: (inv.created ? formatBillingDate(inv.created) : null) ?? 'Invoice',
			amountLabel: formatCents(cents),
			statusLabel: inv.status ?? 'unknown',
			hostedUrl: inv.hosted_invoice_url ?? null
		};
	});
}

/**
 * @param {any} pm Stripe payment method object (card expected)
 * @returns {{ brandLabel: string, last4: string, expLabel: string } | null}
 */
export function shapePaymentMethod(pm) {
	if (!pm) return null;
	const card = pm.card ?? null;
	if (!card) return { brandLabel: pm.type ?? 'Payment method', last4: '', expLabel: '' };
	const brand = String(card.brand ?? 'card');
	return {
		brandLabel: brand.charAt(0).toUpperCase() + brand.slice(1),
		last4: card.last4 ?? '',
		expLabel: card.exp_month && card.exp_year ? `Expires ${card.exp_month}/${card.exp_year}` : ''
	};
}
