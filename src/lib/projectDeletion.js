// src/lib/projectDeletion.js
//
// Deletion contract for projects. Deleting a project is destructive and
// irreversible, so it runs behind three guards:
//
//   1. Ownership — enforced in the server action (same owner rule as editing
//      the project: admin, or the agency the project belongs to).
//   2. Typed confirmation — the project name must be typed exactly.
//   3. Financial protection — any paid invoice blocks deletion outright.
//      Money history is never destroyed by a project delete; the owner is
//      pointed at archiving instead.
//
// Child tables are deleted explicitly (auditable, ordered) with the project
// row last. Tables with ON DELETE CASCADE from projects would follow anyway;
// the explicit pass keeps the wipe deterministic even where the FK lacks it.
// Storage objects are removed from their exact recorded paths before the
// workspace_files rows disappear.

export const PROJECT_DELETE_CHILD_TABLES = [
	'intake_answers',
	'intake_questions',
	'contracts',
	'retainers',
	'project_invites',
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
