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
 * The action SvelteKit will actually dispatch for a request URL: form
 * actions are selected by the FIRST search-param key starting with '/'
 * (kit's call_action iterates the params in order and stops at the
 * first match). Returns the bare action name, or null when the URL
 * names no action.
 * @param {URL} url
 * @returns {string | null}
 */
export function dispatchedActionName(url) {
	for (const key of url.searchParams.keys()) {
		if (key.startsWith('/')) return key.slice(1);
	}
	return null;
}

/**
 * True only when the action that will actually run is a support-session
 * action (enter/exit). The mutation block in hooks.server.js exempts
 * session actions through this predicate — and ONLY through it.
 *
 * The predicate it replaces checked whether an enter/exit key appeared
 * ANYWHERE in the query string, so a crafted URL like
 * `?/deleteFile&/exitSupportView` dispatched deleteFile (the first key)
 * while the block exempted the request (the second key) — the
 * read-only boundary was bypassable by the session holder. Audit fix
 * 2026-11-04; reproduced at the logic level before the change.
 * @param {URL} url
 * @returns {boolean}
 */
export function isSupportSessionAction(url) {
	const name = dispatchedActionName(url);
	return name === 'enterSupportView' || name === 'exitSupportView';
}

/**
 * Execute the support-view mutation decision used by hooks.server.js.
 *
 * This is the hook boundary, isolated with its dependencies injected so
 * it can be tested without a live Supabase project or an authenticated
 * staging session. It returns a 403 Response when the request must be
 * refused, or null when the hook should continue to downstream
 * handling. The decision is fail-closed: a project/session lookup that
 * returns an error, or code that throws while checking, refuses the
 * mutation instead of letting it proceed unverified.
 *
 * @param {{
 *   sessionUser: { id: string, role?: string } | null | undefined,
 *   method: string,
 *   url: URL,
 *   projectId: string | null | undefined,
 *   createAdminClient: () => any,
 *   blockReason: string,
 *   now?: Date
 * }} input
 * @returns {Promise<Response | null>}
 */
export async function evaluateSupportViewMutationBlock({
	sessionUser,
	method,
	url,
	projectId,
	createAdminClient,
	blockReason,
	now = new Date()
}) {
	if (!sessionUser || sessionUser.role !== 'admin' || method === 'GET') return null;

	const path = url.pathname;
	const projectKeyed =
		path.startsWith('/project/') ||
		path.startsWith('/dashboard/') ||
		path.startsWith('/vault/') ||
		path.startsWith('/api/projects/');
	if (!projectKeyed || isSupportSessionAction(url) || !projectId) return null;

	try {
		const admin = createAdminClient();
		const { data: proj, error: projError } = await admin
			.from('projects')
			.select('agency_id')
			.eq('id', projectId)
			.maybeSingle();
		if (projError) {
			console.error('support-view mutation block: project lookup failed:', projError);
			return new Response(blockReason, { status: 403 });
		}
		if (!proj?.agency_id || proj.agency_id === sessionUser.id) return null;

		const { data: sess, error: sessError } = await admin
			.from('support_sessions')
			.select('id')
			.eq('admin_user_id', sessionUser.id)
			.eq('agency_id', proj.agency_id)
			.is('ended_at', null)
			.gt('expires_at', now.toISOString())
			.limit(1);
		if (sessError) {
			console.error('support-view mutation block: session lookup failed:', sessError);
			return new Response(blockReason, { status: 403 });
		}
		return sess && sess.length > 0 ? new Response(blockReason, { status: 403 }) : null;
	} catch (e) {
		console.error('support-view mutation block failed:', e);
		return new Response(blockReason, { status: 403 });
	}
}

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
		console.error('support session create failed:', error);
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
		console.error('support session end failed:', error);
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
