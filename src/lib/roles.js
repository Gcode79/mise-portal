// Role helpers for multi-tenant access control.
// Roles: 'admin' (platform owner, sees everything), 'agency' (paying customer,
// sees only their own clients/projects), 'client' (sees only their own projects).
import { error } from '@sveltejs/kit';

export const ROLE_ADMIN = 'admin';
export const ROLE_AGENCY = 'agency';
export const ROLE_CLIENT = 'client';

/**
 * Look up the caller's role from public.users.
 * Returns 'client' when no row exists yet (brand-new user, pre-grant).
 * @param {any} supabase
 * @param {{ id?: string } | null} user
 * @returns {Promise<string | null>}
 */
export async function getUserRole(supabase, user) {
	if (!user?.id) return null;
	const { data, error } = await supabase
		.from('users')
		.select('role')
		.eq('id', user.id)
		.maybeSingle();
	if (error) {
		// Fail closed: a lookup error must never manufacture a role.
		// requireRoles(null, ...) 403s; equality checks against admin/
		// agency simply do not match. (No-row keeps the documented
		// pre-grant 'client' default below — that is a state, not an error.)
		console.error(`getUserRole: lookup failed for user ${user.id}:`, error.message);
		return null;
	}
	return data?.role ?? ROLE_CLIENT;
}

/** Throw 403 unless role is in the allowed list. Returns the role for chaining.
 * @param {string | null} role
 * @param {string[]} allowed
 * @param {string} [message]
 * @returns {string}
 */
export function requireRoles(role, allowed, message = 'Unauthorized') {
	if (!role || !allowed.includes(role)) throw error(403, message);
	return /** @type {string} */ (role);
}
