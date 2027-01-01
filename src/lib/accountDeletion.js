import { errorText } from './log.js';
// src/lib/accountDeletion.js — Account deletion policy, v1.
//
// Joshua's policy (2026-09-30):
//   1. Users may delete their own account → soft-delete (deleted_at set,
//      row stays, every FK intact, login blocked centrally in hooks).
//   2. Only admins perform system-level deletion — also soft by default.
//   3. Money moves (invoices, retainers) stay available to admin no matter
//      what: a true hard purge is refused while any reference the user.
//
// The decision logic (canSelfDelete, purgeRefusal) is pure and unit-tested.
// The database writes are exercised against the real database by the
// deploy verification.

/** Subscription statuses that are still billable — self-delete is blocked
 * while one of these is live so deletion can never silently keep charging
 * a user who can no longer log in to cancel. Admin delete bypasses this
 * (billing is coordinated separately). */
const BILLABLE_STATUSES = new Set(['active', 'trialing']);

/** True when the user row is soft-deleted. Pure. @param {any} userRow @returns {boolean} */
export function isDeleted(userRow) {
	return !!userRow?.deleted_at;
}

/**
 * Self-service deletion gate. Returns null when deletion may proceed, or
 * the human-readable refusal reason. Pure.
 * @param {{ subscriptionStatus: string }} params
 * @returns {string | null}
 */
export function canSelfDelete({ subscriptionStatus }) {
	if (BILLABLE_STATUSES.has(subscriptionStatus)) {
		return 'You have an active subscription. Cancel it first via Manage Billing — then you can delete your account.';
	}
	return null;
}

/**
 * Hard-purge gate. Returns null when the purge may proceed, or the refusal
 * naming the money records that block it. Pure.
 * @param {{ invoiceCount: number, retainerCount: number }} params
 * @returns {string | null}
 */
export function purgeRefusal({ invoiceCount, retainerCount }) {
	const parts = [];
	if (invoiceCount > 0) parts.push(`${invoiceCount} invoice${invoiceCount === 1 ? '' : 's'}`);
	if (retainerCount > 0) parts.push(`${retainerCount} retainer${retainerCount === 1 ? '' : 's'}`);
	if (parts.length === 0) return null;
	return (
		`Cannot purge this account: it has ${parts.join(' and ')}. ` +
		`Money records must remain available to the admin — use Delete (soft-delete) instead.`
	);
}

/** How many money records reference the user.
 * @param {any} admin
 * @param {string} userId
 * @returns {Promise<{invoiceCount: number, retainerCount: number}>}
 */
async function countMoneyReferences(admin, userId) {
	const [{ count: invoices, error: invError }, { count: retainers, error: retError }] =
		await Promise.all([
			admin.from('invoices').select('id', { count: 'exact', head: true }).eq('agency_id', userId),
			admin.from('retainers').select('id', { count: 'exact', head: true }).eq('agency_id', userId)
		]);
	if (invError) { console.error('Could not count invoices:', errorText(invError)); throw new Error('Could not count invoices.'); }
	if (retError) { console.error('Could not count retainers:', errorText(retError)); throw new Error('Could not count retainers.'); }
	return { invoiceCount: invoices ?? 0, retainerCount: retainers ?? 0 };
}

/** Soft-delete: set deleted_at. The row, and every record pointing at it, stays.
 * @param {any} admin
 * @param {string} userId
 * @returns {Promise<any>}
 */
export async function softDeleteUser(admin, userId) {
	const { data, error } = await admin
		.from('users')
		.update({ deleted_at: new Date().toISOString() })
		.eq('id', userId)
		.is('deleted_at', null)
		.select('id, email, deleted_at')
		.maybeSingle();
	if (error) { console.error('Could not delete account:', errorText(error)); throw new Error('Could not delete account.'); }
	if (!data) throw new Error('Account not found or already deleted.');
	const { error: revokeError } = await admin.from('zapier_connections')
		.update({ revoked_at: new Date().toISOString() }).eq('agency_id', userId);
	if (revokeError) console.error('Deleted-account token revocation failed:', revokeError.message);
	console.log('account soft-deleted: user', userId);
	return data;
}

/** Restore a soft-deleted account.
 * @param {any} admin
 * @param {string} userId
 * @returns {Promise<any>}
 */
export async function restoreUser(admin, userId) {
	const { data, error } = await admin
		.from('users')
		.update({ deleted_at: null })
		.eq('id', userId)
		.not('deleted_at', 'is', null)
		.select('id, email, deleted_at')
		.maybeSingle();
	if (error) { console.error('Could not restore account:', errorText(error)); throw new Error('Could not restore account.'); }
	if (!data) throw new Error('Account not found or not deleted.');
	console.log('account restored: user', userId);
	return data;
}

/**
 * True hard purge. Refused while any invoices or retainers reference the
 * user — the ON DELETE CASCADE FKs must never be allowed to wipe money
 * history. Only call from an admin-gated action.
 * @param {any} admin
 * @param {string} userId
 * @returns {Promise<any>}
 */
export async function purgeUser(admin, userId) {
	const { invoiceCount, retainerCount } = await countMoneyReferences(admin, userId);
	const refusal = purgeRefusal({ invoiceCount, retainerCount });
	if (refusal) throw new Error(refusal);
	const { error } = await admin.from('users').delete().eq('id', userId);
	if (error) { console.error('Could not purge account:', errorText(error)); throw new Error('Could not purge account.'); }
	console.log(`account purged: user ${userId}`);
	return { purged: true };
}
