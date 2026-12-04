// Role helpers for multi-tenant access control.
// Roles: 'admin' (platform owner, sees everything), 'agency' (paying customer,
// sees only their own clients/projects), 'client' (sees only their own projects).
import { error } from '@sveltejs/kit';
import { logAuthDiagnostic } from './authDiag.js';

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
	const resolution = await resolveUserRole(supabase, user);
	return resolution.role;
}

/**
 * Discriminated role resolution (R1, auth-hardening 2026-12-03): a
 * legitimate client role and a FAILED lookup are distinct states.
 * A missing row is a legitimate pre-grant state and resolves as
 * 'client'; a lookup ERROR leaves the role unresolved — callers at
 * authorization gates must deny on unresolved (see
 * requireResolvedRoles and canAccessProject) and the failure is
 * diagnosed with its provider code, never silently defaulted.
 * @param {any} supabase
 * @param {{ id?: string } | null} user
 * @returns {Promise<{ role: string | null, resolved: boolean, code: string }>}
 */
export async function resolveUserRole(supabase, user) {
	if (!user?.id) return { role: null, resolved: false, code: 'no_user' };
	try {
		const { data, error: lookupError } = await supabase
			.from('users')
			.select('role')
			.eq('id', user.id)
			.single();
		if (lookupError) {
			// .single() reports a missing row as PGRST116; on a
			// primary-key lookup that means exactly "no row yet" —
			// the legitimate pre-grant state, resolved as client.
			// Every other error leaves the role UNRESOLVED.
			if (lookupError.code === 'PGRST116') {
				return { role: ROLE_CLIENT, resolved: true, code: 'no_row_pre_grant' };
			}
			logAuthDiagnostic('role_resolution_failed', { code: lookupError.code, userId: user.id });
			return { role: ROLE_CLIENT, resolved: false, code: String(lookupError.code || 'lookup_error') };
		}
		return { role: data?.role ?? ROLE_CLIENT, resolved: true, code: 'ok' };
	} catch (err) {
		logAuthDiagnostic('role_resolution_failed', { code: /** @type {any} */ (err)?.code, userId: user.id });
		return { role: ROLE_CLIENT, resolved: false, code: 'exception' };
	}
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

/** Throw 403 unless the role RESOLVED and is in the allowed list
 * (R1: an unresolved lookup denies at the gate, never grants).
 * @param {{ role: string | null, resolved: boolean }} resolution
 * @param {string[]} allowed
 * @param {string} [message]
 * @returns {string}
 */
export function requireResolvedRoles(resolution, allowed, message = 'Unauthorized') {
	if (!resolution?.resolved || !resolution.role || !allowed.includes(resolution.role)) {
		throw error(403, message);
	}
	return resolution.role;
}
