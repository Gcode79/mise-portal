import { errorText } from './log.js';
// src/lib/supportAccess.js
//
// Support access (Ruling 2 + Architecture Addendum, 2026-10-29).
// Import-free and dependency-injected (the caller passes the admin
// client), in the house pattern of invites.js — safe to unit test.
//
// The model in one paragraph: a studio opts in with the
// users.allow_support_access toggle. An admin enters a studio's
// project routes only by creating a support_sessions row (reason
// required, ~30 minutes, studio-visible in the /settings Support
// Access Log). A live row is what unlocks the read-only route guard
// in canAccessProject; while it is live, mutations on that studio's
// resources are blocked server-side. No impersonation anywhere —
// the admin stays the admin, the session is a key, not a costume.

export const SUPPORT_SESSION_MINUTES = 30;
export const SUPPORT_REASON_MIN = 10;

/**
 * The entry reason is required free text (ticket ID), minimum length
 * enforced server-side (B3) — the studio reads it in their log, so a
 * blank or token reason is not a reason.
 * @param {unknown} reason
 * @returns {{ ok: true, reason: string } | { ok: false, error: string }}
 */
export function validateSupportReason(reason) {
	const text = typeof reason === 'string' ? reason.trim() : '';
	if (text.length < SUPPORT_REASON_MIN) {
		return {
			ok: false,
			error: `Give a reason of at least ${SUPPORT_REASON_MIN} characters — the studio sees it in their access log.`
		};
	}
	return { ok: true, reason: text };
}

/**
 * @param {{ ended_at?: string | null, expires_at?: string | null } | null | undefined} session
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isSessionLive(session, now = new Date()) {
	if (!session || session.ended_at) return false;
	const exp = session.expires_at ? new Date(session.expires_at) : null;
	return !!exp && !Number.isNaN(exp.getTime()) && exp.getTime() > now.getTime();
}

/**
 * The live session for an (admin, studio) pair, if one exists.
 * @param {any} admin service_role client
 * @param {string} adminId
 * @param {string} agencyId the studio's user id
 * @returns {Promise<any | null>}
 */
export async function findActiveSupportSession(admin, adminId, agencyId) {
	const { data } = await admin
		.from('support_sessions')
		.select('id, agency_id, admin_user_id, reason, started_at, expires_at, ended_at')
		.eq('admin_user_id', adminId)
		.eq('agency_id', agencyId)
		.is('ended_at', null)
		.gt('expires_at', new Date().toISOString())
		.order('started_at', { ascending: false })
		.limit(1);
	return (data && data[0]) || null;
}

/**
 * Enter support view: verify the studio's toggle, validate the
 * reason, and write the session row that unlocks the guard. Entering
 * while a session is already live returns that session (no stacking).
 * @param {any} admin service_role client
 * @param {{ adminId: string | undefined, agencyId: string, reason: unknown }} input
 * @returns {Promise<{ session: any } | { error: string }>}
 */
export async function createSupportSession(admin, { adminId, agencyId, reason }) {
	if (!adminId || !agencyId) return { error: 'Not signed in.' };
	const check = validateSupportReason(reason);
	if (!check.ok) return { error: check.error };

	const { data: studio } = await admin
		.from('users')
		.select('allow_support_access')
		.eq('id', agencyId)
		.maybeSingle();
	if (!studio?.allow_support_access) {
		return { error: 'This studio has not enabled support access.' };
	}

	const existing = await findActiveSupportSession(admin, adminId, agencyId);
	if (existing) return { session: existing };

	const now = new Date();
	const expires = new Date(now.getTime() + SUPPORT_SESSION_MINUTES * 60_000);
	const { data, error } = await admin
		.from('support_sessions')
		.insert({
			agency_id: agencyId,
			admin_user_id: adminId,
			reason: check.reason,
			started_at: now.toISOString(),
			expires_at: expires.toISOString()
		})
		.select('id, agency_id, admin_user_id, reason, started_at, expires_at, ended_at')
		.single();
	if (error || !data) {
		console.error('support session create failed:', errorText(error));
		return { error: 'Could not start the support session. Try again.' };
	}
	return { session: data };
}

/**
 * End the live session for an (admin, studio) pair. Returns true when
 * a session was actually ended.
 * @param {any} admin service_role client
 * @param {{ adminId: string | undefined, agencyId: string }} input
 * @returns {Promise<boolean>}
 */
export async function endActiveSupportSession(admin, { adminId, agencyId }) {
	if (!adminId || !agencyId) return false;
	const live = await findActiveSupportSession(admin, adminId, agencyId);
	if (!live) return false;
	const { error } = await admin
		.from('support_sessions')
		.update({ ended_at: new Date().toISOString() })
		.eq('id', live.id)
		.is('ended_at', null);
	if (error) {
		console.error('support session end failed:', errorText(error));
		return false;
	}
	return true;
}

/**
 * The Duration column of the studio's Support Access Log: a live
 * session reads "In progress", one that ran out its window without
 * an Exit reads "Expired", an ended one shows its length.
 * @param {{ started_at: string, expires_at: string, ended_at?: string | null }} session
 * @param {Date} [now]
 * @returns {string}
 */
export function supportSessionDurationLabel(session, now = new Date()) {
	if (isSessionLive(session, now)) return 'In progress';
	if (!session.ended_at) return 'Expired';
	const mins = Math.floor((new Date(session.ended_at).getTime() - new Date(session.started_at).getTime()) / 60_000);
	if (!Number.isFinite(mins) || mins < 1) return '< 1 min';
	return `${mins} min`;
}
