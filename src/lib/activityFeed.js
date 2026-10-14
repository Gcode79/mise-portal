// src/lib/activityFeed.js
//
// Presentation logic for the Activity Timeline rail (UI mirror). Pure
// functions over project_activities rows — the events themselves are
// server-written facts (invoices/contracts/vault/intake code + payment
// RPCs); this module only decides how a row reads in the rail.
//
// Entry anatomy (governing study, addendum #3): time in its own column,
// a node on one continuous line, a BOLD TITLE mapped from the event type,
// and the row's own description as a 1–2 line detail.

import { activityDotTone } from './activityTone.js';

/** Bold rail titles per action_type. Keys cover src writers + RPC writers.
 * @type {Record<string, string>} */
const TITLES = {
	invoice_paid: 'Payment received',
	vault_release: 'Files released',
	contract_signed: 'Contract signed',
	contract_created: 'Contract created',
	contract_sent: 'Contract sent',
	contract_voided: 'Contract voided',
	deliverable_approved: 'Deliverable approved',
	revision_requested: 'Revision requested',
	approval_withdrawn: 'Approval withdrawn',
	add_milestone: 'Milestone added',
	update_milestone: 'Milestone updated',
	invoice_issued: 'Invoice issued',
	retainer_invoice_issued: 'Retainer invoice issued',
	invoice_resent: 'Invoice resent',
	invoice_reminder: 'Payment reminder sent',
	invoice_voided: 'Invoice voided',
	invoice_payment_failed: 'Payment failed',
	invoice_refunded: 'Invoice refunded',
	invoice_disputed: 'Payment disputed',
	upload: 'Files uploaded',
	vault_upload: 'Files uploaded',
	delete_file: 'File deleted',
	restore_file: 'File restored',
	vault_relock: 'Files re-locked',
	project_created: 'Project created',
	retainer_started: 'Retainer started',
	retainer_paused: 'Retainer paused',
	retainer_resumed: 'Retainer resumed',
	retainer_cancelled: 'Retainer cancelled',
	retainer_run_failed: 'Retainer run failed',
	late_fee_applied: 'Late fee applied',
	late_fee_waived: 'Late fee waived',
	client_suspended: 'Client access suspended',
	client_reinstated: 'Client access restored',
	reminder_exhausted: 'Reminders exhausted',
	payment_abandoned: 'Payment abandoned',
	duplicate_payment: 'Duplicate payment',
	void_payment_received: 'Payment on voided invoice',
	dispute_won: 'Dispute won',
	dispute_lost: 'Dispute lost',
	refund_partial: 'Partial refund'
};

/**
 * Event types a CLIENT viewer may see in the rail. Studio-internal events
 * (payment failures, suspensions, reminders, disputes) stay studio-side —
 * the rail is a liability surface, so the client leg shows only the
 * events that are theirs.
 */
export const CLIENT_SAFE_TYPES = new Set([
	'invoice_paid',
	'vault_release',
	'contract_signed',
	'contract_sent',
	'deliverable_approved',
	'revision_requested',
	'add_milestone',
	'update_milestone',
	'upload',
	'vault_upload',
	'invoice_issued',
	'project_created',
	'restore_file'
]);

/**
 * @param {string | null | undefined} actionType
 * @returns {string} the bold rail title for an event
 */
export function activityTitle(actionType) {
	if (typeof actionType === 'string' && TITLES[actionType]) return TITLES[actionType];
	if (typeof actionType === 'string' && actionType.length > 0) {
		// Humanized fallback — an unmapped type still reads honestly.
		const words = actionType.replace(/_/g, ' ');
		return words.charAt(0).toUpperCase() + words.slice(1);
	}
	return 'Activity';
}

/**
 * Split an ISO timestamp into the rail's time-column parts.
 * @param {string} iso
 * @param {Date} [now] injectable for tests
 * @returns {{ time: string, day: string }}
 */
export function activityTimeParts(iso, now = new Date()) {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return { time: '', day: '' };
	const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
	const sameDay = (/** @type {Date} */ a, /** @type {Date} */ b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
	const yesterday = new Date(now);
	yesterday.setDate(now.getDate() - 1);
	let day;
	if (sameDay(d, now)) day = 'Today';
	else if (sameDay(d, yesterday)) day = 'Yesterday';
	else day = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	return { time, day };
}

/**
 * Client-seat voice for an activity detail (CLIENT-1). The stored
 * descriptions are written for the STUDIO — they narrate the client
 * in the third person and use studio vocabulary ("Dunning touch 1 of
 * 4 sent for the $1.00 invoice", "Checkout expired unpaid for the
 * $1.00 invoice — the client left without paying"). The studio seat
 * keeps that copy verbatim; a client viewer gets the same FACT with
 * neutral framing. Applied at render (buildRailEntries, isClient) —
 * the stored record is never rewritten.
 * @param {string | null | undefined} actionType
 * @param {unknown} description
 * @returns {string}
 */
export function clientActivityDetail(actionType, description) {
	const text = typeof description === 'string' ? description : '';
	if (!text) return '';
	const amount = text.match(/\$[\d,]+(?:\.\d{2})?/)?.[0];
	if (actionType === 'invoice_reminder') {
		return amount ? `Payment reminder sent for the ${amount} invoice.` : 'Payment reminder sent.';
	}
	if (actionType === 'payment_abandoned') {
		return amount ? `Checkout expired unpaid for the ${amount} invoice.` : 'Checkout expired unpaid.';
	}
	return text;
}

/**
 * Map raw project_activities rows to rail entries, newest first.
 * @param {Array<any>} rows
 * @param {{ isClient?: boolean, limit?: number, now?: Date }} [opts]
 * @returns {Array<{ id: any, title: string, detail: string, time: string, day: string, tone: string }>}
 */
export function buildRailEntries(rows, opts = {}) {
	const { isClient = false, limit = 30, now = new Date() } = opts;
	return (rows || [])
		.filter((r) => r && (!isClient || CLIENT_SAFE_TYPES.has(r.action_type)))
		.slice(0, limit)
		.map((r) => {
			const { time, day } = activityTimeParts(r.created_at, now);
			const rawDetail = typeof r.description === 'string' ? r.description : '';
			return {
				id: r.id,
				title: activityTitle(r.action_type),
				detail: isClient ? clientActivityDetail(r.action_type, rawDetail) : rawDetail,
				time,
				day,
				tone: activityDotTone(r.action_type)
			};
		});
}
