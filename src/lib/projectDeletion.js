// src/lib/projectDeletion.js
//
// Deletion contract for projects. Deleting a project is destructive and
// irreversible, so it runs behind three guards:
//
//   1. Ownership — enforced in the server action AND re-verified inside the
//      delete_project RPC (admin, or the agency the project belongs to).
//   2. Typed confirmation — the project name must be typed exactly,
//      re-checked inside the RPC against the locked row.
//   3. Financial protection — any paid invoice blocks deletion outright.
//      Money history is never destroyed by a project delete; the owner is
//      pointed at archiving instead. Re-checked inside the RPC so a payment
//      landing mid-delete cannot slip through.
//
// Atomicity (migration 031): the wipe runs in ONE Postgres transaction in
// the delete_project RPC — row lock, guard re-verification, ordered child
// deletes, project row last. Any failure rolls everything back, so partial
// deletion is impossible. Storage objects are recorded in the
// project_storage_cleanup ledger in the same transaction and deleted
// asynchronously (see src/lib/storageCleanup.js); orphaned objects are
// tracked, retryable work — never silent.
//
// PROJECT_DELETE_CHILD_TABLES documents the wipe order. The RPC is the
// authoritative implementation — this list must match migration 031.

export const PROJECT_DELETE_CHILD_TABLES = [
	'intake_answers',
	'intake_questions',
	'contracts',
	'retainers',
	'project_invites',
	'project_members',
	'project_milestones',
	'project_files',
	'workspace_files',
	'project_activities',
	'invoices'
];

/**
 * Pure pre-delete guard. Returns null when deletion may proceed, otherwise a
 * human-readable reason that is safe to surface in the UI. The server action
 * re-runs this on every request — the client-side button state is UX only.
 *
 * @param {{ expectedName: string, typedName: string, paidInvoiceCount: number }} args
 * @returns {string | null}
 */
export function validateProjectDeletion({ expectedName, typedName, paidInvoiceCount }) {
	const expected = (expectedName || '').trim();
	const typed = (typedName || '').trim();
	if (!expected || typed !== expected) {
		return 'Type the project name exactly to confirm deletion.';
	}
	if ((paidInvoiceCount ?? 0) > 0) {
		return 'This project has paid invoices, so deletion is blocked to protect financial records. Archive it instead.';
	}
	return null;
}
