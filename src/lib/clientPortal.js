// src/lib/clientPortal.js
//
// Phase 29: Client portal presentation logic (pure functions, unit tested).
// No Svelte dependencies — testable in Node.

/**
 * Determine the client's single most important next action.
 * Strict priority order:
 *   1. Unpaid invoice → pay to unlock files
 *   2. Unsigned contract → sign agreement
 *   3. Default → all caught up
 *
 * @param {Array<any>} invoices - Project invoices
 * @param {Array<any>} contracts - Project contracts
 * @param {Array<any>} vaultFiles - Vault files (for locked count)
 * @returns {{ type: string, text: string, link: string | null, action: string | null }}
 */
export function getClientActionState(invoices = [], contracts = [], vaultFiles = []) {
	const unpaid = invoices.find((inv) => inv.status === 'sent' || inv.status === 'overdue');
	if (unpaid) {
		const amount = (unpaid.amount_cents / 100).toFixed(2);
		const lockedCount = vaultFiles.filter((f) => f.locked).length;
		const filesText = lockedCount > 0 ? ` to unlock ${lockedCount} file${lockedCount === 1 ? '' : 's'}` : '';
		return { type: 'invoice', text: `Pay $${amount}${filesText}`, link: '#invoices', action: 'pay' };
	}
	const unsigned = contracts.find((c) => c.status === 'sent');
	if (unsigned) {
		return { type: 'contract', text: 'Sign your agreement', link: '#agreements', action: 'sign' };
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
