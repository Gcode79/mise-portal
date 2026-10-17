// One invoice label + one pill variant (Q2-4, cycle-3 board).
//
// THE single source for how an invoice status reads and chips, in every
// seat and every mode: the project page renders it through StatusPill,
// the legacy dashboard seat imports the same label. The mapping below is
// the project page's canonical one, moved verbatim — 'sent' reads
// "Awaiting payment" everywhere. The retired split was a second local
// helper that read 'sent' as "Pending" in the pill while the rows said
// "Awaiting payment"; the regression pin is
// tests/board-q2q3-batch.test.mjs.
/** @param {string} s */
export function invoiceStatusLabel(s) {
	return s === 'sent' ? 'Awaiting payment' : s === 'overdue' ? 'Overdue' : s === 'paid' ? 'Paid' : s === 'void' ? 'Voided' : s === 'refunded' ? 'Refunded' : s === 'disputed' ? 'Disputed' : s;
}

// StatusPill variant for an invoice status (paid/overdue/pending tones;
// anything else reads as a settled 'done') — the project page's former
// local invPillVariant, moved verbatim.
/** @param {string} s @returns {'paid' | 'pending' | 'overdue' | 'done'} */
export function invoiceStatusVariant(s) {
	return s === 'paid' ? 'paid' : s === 'overdue' ? 'overdue' : s === 'sent' ? 'pending' : 'done';
}
