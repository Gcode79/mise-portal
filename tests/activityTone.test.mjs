// tests/activityTone.test.mjs
//
// Unit tests for activityDotTone() in src/lib/activityTone.js — the semantic
// tone behind each activity-log dot on the studio dashboard. No database,
// no network. Run with: npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { activityDotTone } from '../src/lib/activityTone.js';

describe('activityDotTone', () => {
	it('marks forward progress green', () => {
		for (const t of [
			'deliverable_approved',
			'vault_release',
			'restore_file',
			'retainer_started',
			'retainer_resumed',
			'late_fee_waived'
		]) {
			assert.equal(activityDotTone(t), 'success', t);
		}
	});

	it('marks negative or destructive events red', () => {
		for (const t of [
			'invoice_voided',
			'delete_file',
			'payment_abandoned',
			'dispute_unprocessed',
			'retainer_cancelled',
			'retainer_run_failed',
			'refund_unprocessed'
		]) {
			assert.equal(activityDotTone(t), 'danger', t);
		}
	});

	it('marks attention-needed events amber', () => {
		for (const t of [
			'invoice_reminder',
			'reminder_exhausted',
			'revision_requested',
			'approval_withdrawn',
			'late_fee_applied',
			'retainer_paused',
			'void_payment_received',
			'duplicate_payment'
		]) {
			assert.equal(activityDotTone(t), 'warning', t);
		}
	});

	it('marks neutral records blue', () => {
		for (const t of [
			'invoice_issued',
			'retainer_invoice_issued',
			'invoice_resent',
			'upload',
			'vault_upload',
			'add_milestone',
			'update_milestone'
		]) {
			assert.equal(activityDotTone(t), 'info', t);
		}
	});

	it('falls back to neutral for unknown, empty, or missing types', () => {
		assert.equal(activityDotTone('something_new'), 'neutral');
		assert.equal(activityDotTone(''), 'neutral');
		assert.equal(activityDotTone(null), 'neutral');
		assert.equal(activityDotTone(undefined), 'neutral');
	});

	it('covers every action_type written anywhere in src/ AND migrations/', () => {
		// src/ sweep: grep -rho "action_type: '[a-z_]*'" src/ --include="*.js"
		// migrations sweep: action_type literals in project_activities inserts
		// (migrations/007, 012, 021). Both sides must stay covered — a type
		// written only by an RPC (e.g. 'invoice_paid') is still real data.
		const everyType = [
			'add_milestone', 'approval_withdrawn', 'delete_file',
			'deliverable_approved', 'dispute_unprocessed', 'dispute_lost',
			'dispute_won', 'duplicate_payment',
			'invoice_disputed', 'invoice_issued', 'invoice_paid',
			'invoice_payment_failed', 'invoice_refunded', 'invoice_reminder',
			'invoice_resent', 'invoice_voided',
			'late_fee_applied', 'late_fee_waived',
			'payment_abandoned', 'refund_partial', 'refund_unprocessed',
			'reminder_exhausted', 'restore_file', 'retainer_cancelled',
			'retainer_invoice_issued', 'retainer_paused', 'retainer_resumed',
			'retainer_run_failed', 'retainer_started', 'revision_requested',
			'update_milestone', 'upload', 'vault_release', 'vault_relock',
			'vault_upload', 'void_payment_received'
		];
		for (const t of everyType) {
			assert.notEqual(activityDotTone(t), 'neutral', t);
		}
	});

	it('maps the RPC-written money-loop types to the right tones', () => {
		assert.equal(activityDotTone('invoice_paid'), 'success');
		assert.equal(activityDotTone('dispute_won'), 'success');
		assert.equal(activityDotTone('invoice_disputed'), 'danger');
		assert.equal(activityDotTone('dispute_lost'), 'danger');
		assert.equal(activityDotTone('invoice_payment_failed'), 'danger');
		assert.equal(activityDotTone('invoice_refunded'), 'warning');
		assert.equal(activityDotTone('refund_partial'), 'warning');
		assert.equal(activityDotTone('vault_relock'), 'warning');
	});

	it('maps the client-suspend lifecycle to the right tones', () => {
		assert.equal(activityDotTone('client_suspended'), 'warning');
		assert.equal(activityDotTone('client_reinstated'), 'success');
	});
});
