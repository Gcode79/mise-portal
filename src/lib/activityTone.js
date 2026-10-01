// src/lib/activityTone.js
//
// Pure presentation helper: maps a project_activities.action_type to the
// semantic tone of its activity-log dot. Tones:
//   'success' — forward progress (approved, paid/released, restored)
//   'danger'  — negative or destructive (voided, deleted, abandoned)
//   'warning' — needs attention (reminders, revisions, withdrawals, fees)
//   'info'    — neutral record (issued, uploaded, milestones)
//   'neutral' — unknown or missing action type (falls back to the gray dot)
//
// No database, no network. Tested in tests/activityTone.test.mjs.

/** Action types that move the project forward. Green dot. */
const SUCCESS_TYPES = new Set([
	'deliverable_approved',
	'vault_release',
	'restore_file',
	'retainer_started',
	'retainer_resumed',
	'late_fee_waived'
]);

/** Action types that are negative or destructive. Red dot. */
const DANGER_TYPES = new Set([
	'invoice_voided',
	'delete_file',
	'payment_abandoned',
	'dispute_unprocessed',
	'retainer_cancelled',
	'retainer_run_failed',
	'refund_unprocessed'
]);

/** Action types that need the studio's attention. Amber dot. */
const WARNING_TYPES = new Set([
	'invoice_reminder',
	'reminder_exhausted',
	'revision_requested',
	'approval_withdrawn',
	'late_fee_applied',
	'retainer_paused',
	'void_payment_received',
	'duplicate_payment'
]);

/** Action types that are neutral records. Blue dot. */
const INFO_TYPES = new Set([
	'invoice_issued',
	'retainer_invoice_issued',
	'invoice_resent',
	'upload',
	'vault_upload',
	'add_milestone',
	'update_milestone'
]);

/**
 * @param {string | null | undefined} actionType
 * @returns {'success' | 'danger' | 'warning' | 'info' | 'neutral'}
 */
export function activityDotTone(actionType) {
	if (typeof actionType !== 'string' || actionType.length === 0) return 'neutral';
	if (SUCCESS_TYPES.has(actionType)) return 'success';
	if (DANGER_TYPES.has(actionType)) return 'danger';
	if (WARNING_TYPES.has(actionType)) return 'warning';
	if (INFO_TYPES.has(actionType)) return 'info';
	return 'neutral';
}
