import { errorText } from './log.js';
// src/lib/adminAudit.js
//
// W2-4b: the admin action audit log. Admin mutations on admin
// surfaces write a row (actor, action, target, at) to admin_actions;
// /admin renders the recent list. Fail-soft by design — auditing
// must never break the action it records: a failed write is logged
// to the console and the caller's result stands.
//
// Scope (per the W2-4 scope): ADMIN actions on ADMIN surfaces only.
// Project-level events stay in project Activity; support sessions
// have their own table and are not duplicated here.

/**
 * @param {any} admin service_role client
 * @param {{ adminId: string | undefined | null, action: string, target?: string | null }} entry
 * @returns {Promise<void>}
 */
export async function logAdminAction(admin, { adminId, action, target = null }) {
	if (!adminId) return;
	try {
		const { error } = await admin.from('admin_actions').insert({
			admin_user_id: adminId,
			action,
			target
		});
		if (error) console.error('admin action audit write failed:', errorText(error));
	} catch (e) {
		console.error('admin action audit write failed:', errorText(e));
	}
}
