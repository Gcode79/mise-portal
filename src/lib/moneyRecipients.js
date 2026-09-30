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
