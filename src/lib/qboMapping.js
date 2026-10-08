// src/lib/qboMapping.js
// Pure mapping between Mise invoices and QuickBooks Online documents.
//
// Everything here is a pure function of its arguments — no network, no
// database — so the money-touching logic (cents->dollars, DocNumber
// idempotency, line items) is unit-testable and cannot drift.
import { QBO_SCOPES } from './quickbooks.js';

/**
 * Deterministic DocNumber from a Mise invoice id.
 *
 * This is the idempotency key. Re-syncing the same Mise invoice produces the
 * same DocNumber, so QBO updates the existing document instead of creating a
 * duplicate in the studio's books. Truncated to QBO's 21-char limit.
 * @param {string} invoiceId @returns {string}
 */
export function miseDocNumber(invoiceId) {
	return `MISE-${String(invoiceId).replace(/-/g, '').slice(0, 16).toUpperCase()}`;
}

/**
 * Cents -> a fixed 2-decimal string. QBO rejects bare floats for money.
 * Rounds half-up on the cent value, never on a float sum.
 * @param {number} cents
 * @returns {string}
 */
export function centsToMoney(cents) {
	const n = Math.round(Number(cents) || 0);
	const sign = n < 0 ? '-' : '';
	const abs = Math.abs(n);
	return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** @param {string|null|undefined} iso @returns {string} YYYY-MM-DD or '' */
export function toQboDate(iso) {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return d.toISOString().slice(0, 10);
}

/**
 * Find an existing QBO customer by the client's email.
 *
 * Email is the join key: Mise and QBO have no shared id, and the client types
 * the same address into both. Fully qualified so it cannot match
 * "a@b.com" against "xa@b.com".
 * @param {string} email
 * @returns {string} QBO where-clause fragment
 */
export function customerQueryByEmail(email) {
	const safe = String(email || '').replace(/["\\]/g, '');
	if (!safe) return '';
	return `PrimaryEmailAddr = '${safe}'`;
}

/**
 * A QBO customer payload for creating a client we have not seen before.
 * DisplayName must be unique per company — QBO rejects duplicates — so the
 * email is folded in to keep it stable and collision-resistant.
 * @param {{email: string, name?: string|null}} client
 */
export function buildCustomerPayload(client) {
	const email = String(client.email || '').trim();
	const baseName = String(client.name || '').trim() || email.split('@')[0] || 'Client';
	return {
		DisplayName: `${baseName} <${email}>`,
		PrimaryEmailAddr: { Address: email },
		...client.name ? { CompanyName: client.name } : {}
	};
}

/**
 * Build the QBO Invoice payload for a Mise invoice.
 *
 * Mapping decisions, all deliberate:
 *  - ONE line item, not one per file. Mise invoices a project total, and
 *    QBO line detail drives the books; inventing per-file lines would imply
 *    per-file revenue recognition we never agreed with the studio.
 *  - ItemRef 1 is the conventional QBO default "Services" item. Resolving a
 *    real Item id needs a studio-specific preference; that is the one mapping
 *    decision still open, called out below.
 *  - Tax is left at 0. Mise invoices are not tax-calculated (no tax engine
 *    in this codebase), so pushing a tax rate would invent a liability.
 *  - EmailStatus 'NotSet': Mise already sends its own branded email, and
 *    letting QBO send a second one would double-invoice the client.
 *
 * @param {{invoice: any, project: any, clientName?: string|null, qboCustomerId: string, itemId?: string, itemName?: string}} args
 */
export function buildInvoicePayload({ invoice, project, clientName, qboCustomerId, itemId = '1', itemName = 'Services' }) {
	const amount = centsToMoney(invoice.amount_cents);
	return {
		DocNumber: miseDocNumber(invoice.id),
		CustomerRef: { value: qboCustomerId },
		TxnDate: toQboDate(invoice.sent_at || new Date().toISOString()),
		DueDate: toQboDate(invoice.due_at),
		PrivateNote: `Mise project ${project?.project_name ?? ''} (${invoice.id})`.trim(),
		CustomerMemo: { value: `Invoice for ${project?.project_name ?? 'your project'}` },
		EmailStatus: 'NotSet',
		Line: [
			{
				Amount: amount,
				DetailType: 'SalesItemLineDetail',
				Description: project?.project_name
					? `${project.project_name}${invoice.retainer_label ? ` — ${invoice.retainer_label}` : ''}`
					: 'Professional services',
				SalesItemLineDetail: {
					ItemRef: { value: itemId, name: itemName },
					Qty: 1,
					UnitPrice: amount
				}
			}
		],
		// No TaxDetail: Mise does not calculate tax. See note above.
		BillEmail: { Address: project?.client_email ?? '' }
	};
}

/** Payload that voids an existing QBO invoice. QBO has no delete for a synced doc. */
export function buildVoidPayload() {
	return { void: 'void' };
}

export { QBO_SCOPES };