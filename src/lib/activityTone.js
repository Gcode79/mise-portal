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
//
// Source-of-truth note: action types are written by BOTH src/ code and
// database RPCs (migrations/007, 012, 021, 024). A sweep of only one side
// misses real production types (2026-10-01: 'invoice_paid' from the
// apply_invoice_payment RPC rendered gray because the src/-only sweep
// missed it). Keep this mapping covering both.

/** Action types that move the project forward. Green dot. */
const SUCCESS_TYPES = new Set([
	'deliverable_approved',
	'vault_release',
	'restore_file',
	'retainer_started',
	'retainer_resumed',
	'late_fee_waived',
	// Written by the apply_invoice_payment RPC (migrations/007, 012):
	'invoice_paid',
	'dispute_won',
	// Written by the resumeClient dashboard action: access restored.
	'client_reinstated',
	// A signed agreement is forward progress (rail + dashboard feed).
	'contract_signed'
]);

/** Action types that are negative or destructive. Red dot. */
const DANGER_TYPES = new Set([
	'invoice_voided',
	'delete_file',
	'payment_abandoned',
	'dispute_unprocessed',
	'retainer_cancelled',
	'retainer_run_failed',
	'refund_unprocessed',
	// Written by RPCs (migrations/007, 021):
	'invoice_disputed',
	'dispute_lost',
	'invoice_payment_failed'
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
	'duplicate_payment',
	// Written by the refund/dispute RPCs (migration 021): money moved back
	// out or files were re-locked — terminal but needs the studio's eyes.
	'invoice_refunded',
	'refund_partial',
	// Written by the suspendClient dashboard action: the studio cut the
	// client leg — needs the studio's eyes until resolved.
	'client_suspended',
	'vault_relock'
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
