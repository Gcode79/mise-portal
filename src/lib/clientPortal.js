// src/lib/clientPortal.js
//
// Phase 29: Client portal presentation logic (pure functions, unit tested).
// No Svelte dependencies — testable in Node.

/**
 * Determine the client's single most important next action.
 * Strict priority order:
 *   1. Unpaid invoice → pay to unlock files
 *   2. Unsigned contract → sign agreement
 *   3. Pending approval → review the version the studio sent
 *   4. Default → all caught up
 *
 * @param {Array<any>} invoices - Project invoices
 * @param {Array<any>} contracts - Project contracts
 * @param {Array<any>} vaultFiles - Vault files (for locked count)
 * @param {Array<any>} [approvals] - Deliverable versions (migration 066);
 *   any entry with status 'pending' is awaiting the client's decision.
 *   Optional: callers that pass nothing keep the legacy behaviour.
 * @returns {{ type: string, text: string, link: string | null, action: string | null }}
 */
export function getClientActionState(invoices = [], contracts = [], vaultFiles = [], approvals = []) {
	const unpaidAll = invoices.filter((inv) => inv.status === 'sent' || inv.status === 'overdue');
	const unpaid = unpaidAll[0];
	if (unpaid) {
		const amount = (unpaid.amount_cents / 100).toFixed(2);
		// Name the referent (cycle-3 board Q1-4): the milestone this
		// invoice bills, and how many unpaid invoices exist in total —
		// a bare amount asserts one number and hides the others.
		const titleText = unpaid.milestone_title ? ` for ${unpaid.milestone_title}` : '';
		const lockedCount = vaultFiles.filter((f) => f.locked).length;
		const filesText = lockedCount > 0 ? ` to unlock ${lockedCount} file${lockedCount === 1 ? '' : 's'}` : '';
		const countText = unpaidAll.length > 1 ? ` — 1 of ${unpaidAll.length} unpaid` : '';
		return { type: 'invoice', text: `Pay $${amount}${titleText}${filesText}${countText}`, link: '#invoices', action: 'pay' };
	}
	const unsigned = contracts.find((c) => c.status === 'sent');
	if (unsigned) {
		return { type: 'contract', text: 'Sign your agreement', link: '#agreements', action: 'sign' };
	}
	const pendingApprovals = (approvals || []).filter((a) => a?.status === 'pending');
	const pendingApproval = pendingApprovals[0];
	if (pendingApproval) {
		// Name the referent, like the invoice branch: which deliverable,
		// which version, and how many are waiting in total.
		const titleText = pendingApproval.title ? `: ${pendingApproval.title}` : ' your files';
		const versionText = pendingApproval.versionNumber ? ` (v${pendingApproval.versionNumber})` : '';
		const countText = pendingApprovals.length > 1 ? ` — 1 of ${pendingApprovals.length} waiting` : '';
		return { type: 'approval', text: `Review and approve${titleText}${versionText}${countText}`, link: '#vault', action: 'review' };
	}
	return { type: 'caught-up', text: "You're all caught up ✓", link: null, action: null };
}

/**
 * Get the visible tab list for a viewer.
 * Clients: Vault first, Bookings hidden when empty, then Billing, Agreements.
 * Studio: all tabs in default order.
 *
 * @param {boolean} isClient - Whether the viewer is a client
 * @param {Array<any>} bookings - Project bookings
 * @returns {Array<Array<string>>} [key, label] pairs
 */
export function getVisibleTabs(isClient, bookings = []) {
	if (!isClient) {
		return [['vault', 'Vault'], ['bookings', 'Bookings'], ['invoices', 'Billing & Invoices'], ['agreements', 'Agreements & Intake'], ['messages', 'Messages']];
	}
	/** @type {Array<Array<string>>} */
	const tabs = [['vault', 'Vault']];
	if (bookings.length > 0) tabs.push(['bookings', 'Bookings']);
	tabs.push(['invoices', 'Billing & Invoices']);
	tabs.push(['agreements', 'Agreements & Intake']);
	tabs.push(['messages', 'Messages']);
	return tabs;
}

/**
 * UI mirror (Phase 1) workspace tabs. Overview is the base page; the other
 * four are real routes (hash deep-links) presented as centered pop-out
 * panels over it. Keys reuse the existing section keys so all section
 * state, forms, and deep links keep working: the vault tab's key is
 * 'vault', Contracts = 'agreements'. Bookings is not a mirror tab — its
 * section renders inside the Overview base.
 *
 * ORDER + LABELS follow the app sidebar, the primary nav (Oct 31
 * consistency ruling): Messages · Contracts · Invoices · Vault — the
 * tab formerly labelled 'Files' carries the sidebar's word, 'Vault'.
 *
 * @returns {Array<Array<string>>} [key, label] pairs
 */
export function getMirrorTabs() {
	return [
		['overview', 'Overview'],
		['messages', 'Messages'],
		['agreements', 'Contracts'],
		['invoices', 'Invoices'],
		['vault', 'Vault']
	];
}

/** Mirror tabs that open as centered panels over the Overview base. */
export const MIRROR_PANEL_TABS = ['messages', 'invoices', 'vault', 'agreements'];

/**
 * @param {string} key
 * @returns {boolean} whether the mirror tab presents as a centered panel
 */
export function isMirrorPanelTab(key) {
	return MIRROR_PANEL_TABS.includes(key);
}
