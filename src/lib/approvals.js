// src/lib/approvals.js
//
// Deliverable approval loop (migration 066): pure logic, unit tested.
// No Svelte dependencies, no database access — the routes in
// src/routes/project/[id]/+page.server.js do the I/O and the
// entitlement checks (canAccessProject); the helpers here own the
// version arithmetic, the decision state machine, the history shape,
// and the per-attempt guards so all of it is testable in Node.
//
// A version is born 'pending'. The project's client records exactly
// one decision: 'approved' or 'changes_requested'. Decided versions
// are immutable history. Approval NEVER releases the underlying vault
// file — unlocking stays payment-driven (project_files.released_at).

/** The status every version starts in. */
export const APPROVAL_STATUS_PENDING = 'pending';

/** The two decisions a client may record on a pending version. */
export const APPROVAL_DECISIONS = ['approved', 'changes_requested'];

/**
 * @typedef {Object} ApprovalVersion
 * @property {string} id
 * @property {string} deliverable_id
 * @property {string} project_id
 * @property {string} project_file_id
 * @property {number} version_number
 * @property {string} status - 'pending' | 'approved' | 'changes_requested'
 * @property {string | null} [sent_by]
 * @property {string} [created_at]
 * @property {string | null} [decided_by]
 * @property {string | null} [decided_at]
 */

/**
 * The next version number for a deliverable's lineage: one past the
 * highest existing number, or 1 when nothing has been sent yet.
 * Non-numeric / missing numbers are ignored rather than trusted.
 *
 * @param {Array<Partial<ApprovalVersion>>} versions - existing versions of ONE deliverable
 * @returns {number}
 */
export function nextVersionNumber(versions = []) {
	let max = 0;
	for (const v of versions || []) {
		const n = Number(v?.version_number);
		if (Number.isFinite(n) && n > max) max = n;
	}
	return max + 1;
}

/**
 * The version currently awaiting a decision: the highest-numbered
 * pending version, or null when nothing is waiting. (A lineage can
 * hold at most one pending version in practice — the studio sends the
 * next version after a decision — but if data ever holds more, the
 * newest is the one the client is being asked about.)
 *
 * @param {Array<ApprovalVersion>} versions
 * @returns {ApprovalVersion | null}
 */
export function currentPendingVersion(versions = []) {
	let best = null;
	for (const v of versions || []) {
		if (v?.status !== APPROVAL_STATUS_PENDING) continue;
		if (!best || Number(v.version_number) > Number(best.version_number)) best = v;
	}
	return best;
}

/**
 * Apply a client decision to a version. Pure transition: returns a NEW
 * version object with the decision recorded, or null when the
 * transition is not allowed (version not pending, or the decision is
 * not one of the two recordable decisions). The caller persists the
 * returned object; the input is never mutated.
 *
 * @param {ApprovalVersion} version
 * @param {string} decision - 'approved' | 'changes_requested'
 * @param {string} decidedBy - the deciding user's id
 * @param {string} decidedAt - ISO timestamp of the decision
 * @returns {ApprovalVersion | null}
 */
export function applyApprovalDecision(version, decision, decidedBy, decidedAt) {
	if (!version || version.status !== APPROVAL_STATUS_PENDING) return null;
	if (!APPROVAL_DECISIONS.includes(decision)) return null;
	if (!decidedBy || !decidedAt) return null;
	return { ...version, status: decision, decided_by: decidedBy, decided_at: decidedAt };
}

/**
 * The read-only display label for a version's state. A decided
 * version's status IS its decision.
 *
 * @param {string} status
 * @returns {string}
 */
export function approvalDecisionLabel(status) {
	if (status === 'approved') return 'Approved';
	if (status === 'changes_requested') return 'Changes requested';
	return 'Awaiting review';
}

/**
 * Shape version rows into the read-only history list: newest version
 * first, each entry carrying its decision, decider and timestamps.
 * Decider display names are resolved by the caller (the route knows
 * the viewer's identity and the project's client address) and passed
 * in as a { userId: label } map; an unmapped decider falls back to
 * 'Client', the only role that can decide in this loop.
 *
 * @param {Array<ApprovalVersion & { title?: string | null, file_name?: string | null }>} versions
 * @param {Record<string, string>} [deciderLabels]
 * @returns {Array<Object>} history entries, newest first
 */
export function shapeApprovalHistory(versions = [], deciderLabels = {}) {
	return [...(versions || [])]
		.sort((a, b) => {
			// Newest sent first; version number breaks same-instant ties.
			const byTime = String(b?.created_at ?? '').localeCompare(String(a?.created_at ?? ''));
			return byTime !== 0 ? byTime : Number(b?.version_number ?? 0) - Number(a?.version_number ?? 0);
		})
		.map((v) => ({
			id: v.id,
			deliverableId: v.deliverable_id,
			projectFileId: v.project_file_id,
			title: v.title ?? v.file_name ?? null,
			versionNumber: v.version_number,
			versionLabel: `v${v.version_number}`,
			status: v.status,
			decisionLabel: approvalDecisionLabel(v.status),
			sentBy: v.sent_by ?? null,
			sentAt: v.created_at ?? null,
			decidedBy: v.decided_by ?? null,
			deciderLabel: v.decided_by ? (deciderLabels[v.decided_by] ?? 'Client') : null,
			decidedAt: v.decided_at ?? null
		}));
}

/**
 * The actionable subset of the load's shaped pending approvals:
 * the entries the client can actually decide right now. A shaped
 * entry is actionable exactly when the decision guard's file
 * conditions hold for it — the file is still locked
 * (fileReleasedAt unset) and the entry is previewable. On the
 * shaped row, previewable is false whenever the file is missing
 * from the live vault rows (trashed or gone) or is not an image,
 * which is precisely the guard's missing/trashed/non-image
 * refusal set; released files are excluded by fileReleasedAt.
 * The card's prompt and count are computed from this subset, so
 * a stored pending version whose file has been released or
 * trashed can never produce a review prompt for a decision the
 * client cannot make. Stored rows and the history shape are
 * untouched — this is a projection, not a lifecycle change, and
 * enforcement stays with approvalDecisionGuard at decision time.
 *
 * @param {Array<any>} pending - shaped pending entries from the project load
 * @returns {Array<any>} the actionable subset, order preserved
 */
export function actionablePendingApprovals(pending = []) {
	return (pending || []).filter(
		(v) => v && v.status === APPROVAL_STATUS_PENDING && v.previewable === true && !v.fileReleasedAt
	);
}

/**
 * Whether a vault file can be shown on the approval review surface at
 * all. This mirrors the preview route's authoritative image predicate
 * EXACTLY (src/routes/vault/[projectId]/preview/[fileId]/+server.js):
 * an image is previewable when preview_kind says so OR the content
 * type is an image type. Approvals are image-only in this release —
 * locked non-image files have no proof surface and are refused at
 * send and at decision time. There is never a fallback to the
 * original bytes.
 *
 * @param {any} file - a project_files row (or the fields of one)
 * @returns {boolean}
 */
export function isApprovalPreviewable(file) {
	if (!file) return false;
	return file.preview_kind === 'image' || (file.content_type || '').startsWith('image/');
}

/**
 * Guard for a client decision attempt. The route has already run its
 * entitlement chain (canAccessProject, archived/suspended gates) —
 * this helper owns the approval-specific refusals so they are unit
 * testable: the caller must be the client leg, the version must
 * belong to the project in scope, and it must still be pending.
 *
 * When the caller passes `file` (the decide action always does — the
 * version's CURRENT project_files row, re-read at decision time), the
 * file's eligibility is revalidated here: page data rendered earlier
 * is never trusted. A file that was released, trashed, or is not an
 * image cannot receive a decision. Callers that omit `file` keep the
 * version-only behaviour.
 *
 * @param {{ role: string | null, version: ApprovalVersion | null, projectId: string, file?: any }} args
 * @returns {string | null} an error message, or null when the decision may proceed
 */
export function approvalDecisionGuard({ role, version, projectId, file }) {
	if (role !== 'client') return 'Only the project client can decide on an approval.';
	if (!version) return 'That approval version no longer exists.';
	if (version.project_id !== projectId) return 'That approval belongs to a different project.';
	if (version.status !== APPROVAL_STATUS_PENDING) return 'That version has already been decided.';
	if (file !== undefined) {
		if (!file || file.deleted_at) return 'That file no longer exists.';
		if (file.released_at) return 'That file has already been released.';
		if (!isApprovalPreviewable(file)) return 'Only image files can be approved.';
	}
	return null;
}

/**
 * Guard for a studio send attempt: the caller must be on the studio
 * leg (agency or admin, mirroring canManageVault), and the file must
 * be a live, still-locked, image vault file of the project in scope —
 * released files and non-image files are refused here, server-side,
 * no matter what the rendered page showed.
 *
 * @param {{ role: string | null, file: any, projectId: string }} args
 * @returns {string | null} an error message, or null when the send may proceed
 */
export function approvalSendGuard({ role, file, projectId }) {
	if (role !== 'agency' && role !== 'admin') return 'Only the owning studio can send a file for approval.';
	if (!file || file.deleted_at) return 'That file no longer exists.';
	if (file.project_id !== projectId) return 'That file belongs to a different project.';
	if (!file.is_vault) return 'Only vault files can be sent for approval.';
	if (file.released_at) return 'That file has already been released.';
	if (!isApprovalPreviewable(file)) return 'Only image files can be sent for approval.';
	return null;
}
