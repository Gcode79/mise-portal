// src/lib/studioMoney.js
//
// Per-studio money aggregation — the ONE derivation behind both the
// /admin observatory rows and the /admin/studios/[id] drill-down, so
// the two surfaces can never disagree (W2-1 acceptance: the drill-down
// matches the observatory exactly, by construction, not by care).
//
// Rules (extracted verbatim from the observatory's original inline
// computation):
//   pending = status 'sent' or 'overdue' (open client invoices)
//   paid    = status 'paid'
//   take    = per paid invoice, applicationFeeFor(amount, the
//             invoice's own recorded take_rate_bps, falling back to
//             the standard rate) — the invoice's record wins, per the
//             W1-3 audit rule.
// Invoices belong to a studio through their project (invoices carry
// project_id; projects carry agency_id) — callers pass the studio's
// invoices, already attributed.

import { TAKE_RATE_BPS, applicationFeeFor } from './billing.js';

export const PENDING_INVOICE_STATUSES = new Set(['sent', 'overdue']);

/**
 * The platform fee a paid invoice earned, in cents.
 * @param {{ amount_cents?: number | null, take_rate_bps?: number | null }} inv
 * @returns {number}
 */
export function invoiceFeeCents(inv) {
	return applicationFeeFor(inv?.amount_cents ?? 0, inv?.take_rate_bps ?? TAKE_RATE_BPS.standard);
}

/**
 * @param {Array<{ amount_cents?: number | null, status?: string | null, take_rate_bps?: number | null }>} invoices
 * @returns {{ pendingCount: number, pendingCents: number, paidCount: number, paidCents: number, takeCents: number }}
 */
export function summarizeStudioInvoices(invoices) {
	const list = invoices ?? [];
	let pendingCount = 0;
	let pendingCents = 0;
	let paidCount = 0;
	let paidCents = 0;
	let takeCents = 0;
	for (const inv of list) {
		if (PENDING_INVOICE_STATUSES.has(/** @type {string} */ (inv.status))) {
			pendingCount += 1;
			pendingCents += inv.amount_cents ?? 0;
		} else if (inv.status === 'paid') {
			paidCount += 1;
			paidCents += inv.amount_cents ?? 0;
			takeCents += invoiceFeeCents(inv);
		}
	}
	return { pendingCount, pendingCents, paidCount, paidCents, takeCents };
}

/**
 * The rate the studio ACTUALLY paid on its paid volume, in basis
 * points — realized from the money, not the price list. Null when the
 * studio has no paid volume (no rate exists to show).
 * @param {{ paidCents: number, takeCents: number }} summary
 * @returns {number | null}
 */
export function effectiveTakeRateBps(summary) {
	if (!summary || !(summary.paidCents > 0)) return null;
	return (summary.takeCents / summary.paidCents) * 10000;
}
