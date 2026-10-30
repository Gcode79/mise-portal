// src/lib/dunning.js
//
// The read model for /admin/dunning (W2-2, B4 stream 1): studios
// failing to pay MISE, in the Stripe Revenue Recovery operator shape.
// Pure functions over ledger rows (platform_dunning_events) + the
// current past_due studio set, so the math is unit-testable and the
// page is a thin render.
//
// Definitions, stated so the numbers can't drift:
//   failed volume   = Σ amount_due over invoice.payment_failed rows
//   failed invoices = DISTINCT invoice_ids among failure rows (one
//                     invoice fails once per attempt; the attempts
//                     are events, the queue item is the invoice)
//   recovered       = a paid invoice (payment_succeeded row) whose
//                     attempt_count > 1 (Stripe retried it) OR whose
//                     invoice_id has an earlier failure row
//   failure rate    = failed invoices ÷ all invoices that reached a
//                     payment outcome (failed + paid) in the ledger
//   recovery rate   = recovered invoices ÷ failed invoices
// Rates are null when their denominator is zero — the page renders
// those as "no data yet", never as an invented 0% or 100%.

/**
 * @param {any[]} events ledger rows, any order
 * @returns {{
 *   failedVolumeCents: number, failedEventCount: number, failedInvoiceCount: number,
 *   recoveredVolumeCents: number, recoveredCount: number, paidInvoiceCount: number,
 *   failureRate: number | null, recoveryRate: number | null,
 *   declineBreakdown: Array<{ code: string, count: number, volumeCents: number }>,
 *   firstRecordedAt: string | null
 * }}
 */
export function summarizeDunning(events) {
	const rows = events ?? [];
	const failures = rows.filter((r) => r.event_type === 'invoice.payment_failed');
	const successes = rows.filter((r) => r.event_type === 'invoice.payment_succeeded');

	const failedInvoices = new Set(failures.map((r) => r.invoice_id).filter(Boolean));
	const failedVolumeCents = failures.reduce((s, r) => s + (r.amount_cents ?? 0), 0);

	const recoveredRows = successes.filter(
		(r) => (r.attempt_count ?? 0) > 1 || (r.invoice_id && failedInvoices.has(r.invoice_id))
	);
	const recoveredInvoices = new Set(recoveredRows.map((r) => r.invoice_id).filter(Boolean));
	const recoveredVolumeCents = recoveredRows.reduce((s, r) => s + (r.amount_cents ?? 0), 0);

	const paidInvoices = new Set(successes.map((r) => r.invoice_id).filter(Boolean));
	const outcomeInvoices = new Set([...failedInvoices, ...paidInvoices]);

	/** @type {Map<string, { code: string, count: number, volumeCents: number }>} */
	const byCode = new Map();
	for (const r of failures) {
		const code = r.decline_code || 'not_recorded';
		const entry = byCode.get(code) ?? { code, count: 0, volumeCents: 0 };
		entry.count += 1;
		entry.volumeCents += r.amount_cents ?? 0;
		byCode.set(code, entry);
	}

	const stamps = rows.map((r) => r.event_created_at).filter(Boolean).sort();

	return {
		failedVolumeCents,
		failedEventCount: failures.length,
		failedInvoiceCount: failedInvoices.size,
		recoveredVolumeCents,
		recoveredCount: recoveredInvoices.size,
		paidInvoiceCount: paidInvoices.size,
		failureRate: outcomeInvoices.size > 0 ? failedInvoices.size / outcomeInvoices.size : null,
		recoveryRate: failedInvoices.size > 0 ? recoveredInvoices.size / failedInvoices.size : null,
		declineBreakdown: [...byCode.values()].sort((a, b) => b.count - a.count),
		firstRecordedAt: stamps[0] ?? null
	};
}

/**
 * The current queue: one row per past_due studio, enriched with its
 * LATEST ledger failure (amount due, attempt count, next attempt)
 * when one has been recorded since the ledger began.
 * @param {Array<{ id: string, name: string, email: string, plan: string, pastDueSince: string | null }>} pastDueStudios
 * @param {any[]} events ledger rows
 * @returns {Array<any>}
 */
export function buildDunningQueue(pastDueStudios, events) {
	const failures = (events ?? []).filter((r) => r.event_type === 'invoice.payment_failed');
	return (pastDueStudios ?? []).map((studio) => {
		const mine = failures
			.filter((r) => r.agency_id === studio.id)
			.sort((a, b) => String(b.event_created_at).localeCompare(String(a.event_created_at)));
		const latest = mine[0] ?? null;
		return {
			...studio,
			amountDueCents: latest?.amount_cents ?? null,
			attemptCount: latest?.attempt_count ?? null,
			nextAttemptAt: latest?.next_attempt_at ?? null,
			declineCode: latest?.decline_code ?? null,
			failureCount: mine.length
		};
	});
}

/**
 * Disputes on platform charges, open first (needs_response /
 * warning_needs_response), then by deadline. One row per dispute —
 * the LATEST event for each dispute_id wins (a closed event updates
 * its created row's story).
 * @param {any[]} events ledger rows
 * @returns {Array<any>}
 */
export function summarizeDisputes(events) {
	/** @type {Map<string, any>} */
	const byDispute = new Map();
	const disputeRows = (events ?? [])
		.filter((r) => r.event_type === 'charge.dispute.created' || r.event_type === 'charge.dispute.closed')
		.sort((a, b) => String(a.event_created_at).localeCompare(String(b.event_created_at)));
	for (const r of disputeRows) {
		if (!r.dispute_id) continue;
		byDispute.set(r.dispute_id, r);
	}
	const OPEN = new Set(['needs_response', 'warning_needs_response', 'under_review', 'warning_under_review']);
	return [...byDispute.values()].sort((a, b) => {
		const aOpen = OPEN.has(a.dispute_status) ? 0 : 1;
		const bOpen = OPEN.has(b.dispute_status) ? 0 : 1;
		if (aOpen !== bOpen) return aOpen - bOpen;
		return String(a.dispute_due_by ?? '9999').localeCompare(String(b.dispute_due_by ?? '9999'));
	});
}
