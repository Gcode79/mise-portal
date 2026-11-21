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
 * Guard for a client decision attempt. The route has already run its
 * entitlement chain (canAccessProject, archived/suspended gates) —
 * this helper owns the approval-specific refusals so they are unit
 * testable: the caller must be the client leg, the version must
 * belong to the project in scope, and it must still be pending.
 *
 * @param {{ role: string | null, version: ApprovalVersion | null, projectId: string }} args
 * @returns {string | null} an error message, or null when the decision may proceed
 */
export function approvalDecisionGuard({ role, version, projectId }) {
	if (role !== 'client') return 'Only the project client can decide on an approval.';
	if (!version) return 'That approval version no longer exists.';
	if (version.project_id !== projectId) return 'That approval belongs to a different project.';
	if (version.status !== APPROVAL_STATUS_PENDING) return 'That version has already been decided.';
	return null;
}

/**
 * Guard for a studio send attempt: the caller must be on the studio
 * leg (agency or admin, mirroring canManageVault), and the file must
 * be a live vault file of the project in scope.
 *
 * @param {{ role: string | null, file: any, projectId: string }} args
 * @returns {string | null} an error message, or null when the send may proceed
 */
export function approvalSendGuard({ role, file, projectId }) {
	if (role !== 'agency' && role !== 'admin') return 'Only the owning studio can send a file for approval.';
	if (!file || file.deleted_at) return 'That file no longer exists.';
	if (file.project_id !== projectId) return 'That file belongs to a different project.';
	if (!file.is_vault) return 'Only vault files can be sent for approval.';
	return null;
}
