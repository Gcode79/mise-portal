// src/lib/dashboardAttention.js
//
// Phase 31: Studio Command Center — pure attention-flag computation.
// A project "needs attention" when it has unpaid invoices (sent/overdue)
// or unsigned contracts (sent, awaiting signature). Draft/void records are
// not attention-worthy; paid/signed are done.

/** Invoice statuses that mean "money is outstanding". */
export const UNPAID_INVOICE_STATUSES = ['sent', 'overdue'];

/** Contract status that means "awaiting the client's signature". */
export const UNSIGNED_CONTRACT_STATUS = 'sent';

/**
 * Aggregate per-project attention flags from invoice/contract rows.
 * Pure — unit tested.
 *
 * @param {Array<{project_id: string, status: string, amount_cents?: number}>} invoices
 * @param {Array<{project_id: string, status: string}>} contracts
 * @returns {Record<string, {unpaidInvoices: number, unpaidCents: number, unsignedContracts: number}>}
 *   Only projects with at least one flag appear in the result.
 */
export function getAttentionByProject(invoices, contracts) {
	/** @type {Record<string, {unpaidInvoices: number, unpaidCents: number, unsignedContracts: number}>} */
	const byProject = {};
	const ensure = (/** @type {string} */ projectId) =>
		(byProject[projectId] ||= { unpaidInvoices: 0, unpaidCents: 0, unsignedContracts: 0 });

	for (const inv of invoices || []) {
		if (!inv?.project_id) continue;
		if (!UNPAID_INVOICE_STATUSES.includes(inv.status)) continue;
		const a = ensure(inv.project_id);
		a.unpaidInvoices += 1;
		a.unpaidCents += inv.amount_cents || 0;
	}
	for (const c of contracts || []) {
		if (!c?.project_id) continue;
		if (c.status !== UNSIGNED_CONTRACT_STATUS) continue;
		ensure(c.project_id).unsignedContracts += 1;
	}
	return byProject;
}

/**
 * Project IDs that need attention, sorted by urgency: projects with overdue
 * invoices first, then by total unpaid amount descending.
 *
 * @param {Record<string, {unpaidInvoices: number, unpaidCents: number, unsignedContracts: number}>} byProject
 * @param {Array<{project_id: string, status: string}>} invoices Full invoice rows (for overdue detection)
 * @returns {string[]}
 */
export function sortAttentionProjects(byProject, invoices) {
	const hasOverdue = new Set(
		(invoices || []).filter((i) => i?.status === 'overdue').map((i) => i.project_id)
	);
	return Object.keys(byProject).sort((a, b) => {
		const overdueA = hasOverdue.has(a) ? 0 : 1;
		const overdueB = hasOverdue.has(b) ? 0 : 1;
		if (overdueA !== overdueB) return overdueA - overdueB;
		return byProject[b].unpaidCents - byProject[a].unpaidCents;
	});
}
