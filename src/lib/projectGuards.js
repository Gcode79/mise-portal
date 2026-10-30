// src/lib/projectGuards.js
//
// Pure project-state predicates. Zero imports — safe to use from any server
// module and from unit tests (no $app/server chain).
//
// ARCHIVED = READ-ONLY HISTORY. Every mutation that writes into a project
// must fail closed on archived projects. The check is ALWAYS a JS property
// read (never a `.eq('is_archived', …)` query filter): is_archived may not
// exist pre-migration-016, and a filter on a missing column would 500,
// while a read of a possibly-undefined property is safe.

/**
 * Whether the project is archived. Single source of truth for the
 * archived check — use this everywhere instead of re-implementing it.
 * @param {{ is_archived?: boolean } | null | undefined} project
 * @returns {boolean}
 */
export function isArchivedProject(project) {
	return !!project?.is_archived;
}

/**
 * Where to send a request for an archived project on a full-page surface
 * (the project dashboard page). Returns the redirect target, or null when
 * the project is live. Archived projects are read-only history — a full
 * page must never render one as active, so it bounces to the dashboard
 * where View archived offers Restore. This matches the archive action's
 * own post-archive redirect. Single source of truth for the target so
 * every full-page surface agrees.
 * @param {{ is_archived?: boolean } | null | undefined} project
 * @returns {string | null}
 */
export function archivedProjectRedirectTarget(project) {
	return isArchivedProject(project) ? '/dashboard' : null;
}

/**
 * The locked refusal for destructive controls in a read-only support
 * context (Joshua's ruling B1, 2026-10-29 — exact string, do not paraphrase).
 */
export const SUPPORT_VIEW_BLOCK_REASON = 'Disabled in read-only support view';

/**
 * Whether this user may run the DESTRUCTIVE controls (revoke invite,
 * archive, delete) on a project. B1 (2026-10-29): destructive controls are
 * strictly owner-only — the user's id must match the project's agency_id.
 * An admin matches inside its OWN workspace (its projects carry its id as
 * agency_id) and nowhere else; inside another studio's project the admin
 * is on the read-only support path and these controls are blocked with
 * SUPPORT_VIEW_BLOCK_REASON. Deliberately role-free: agency match is the
 * whole rule.
 * @param {string | null | undefined} userId
 * @param {{ agency_id?: string } | null | undefined} project
 * @returns {boolean}
 */
export function canRunDestructiveControls(userId, project) {
	return !!userId && !!project && project.agency_id === userId;
}
