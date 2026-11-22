// tests/approvals.test.mjs
//
// Approval loop (migration 066) — pure logic tests for
// src/lib/approvals.js: version numbering, the decision state
// machine, history shaping, and the send/decision guards (the
// helper-level authorization checks the routes run after their
// entitlement chains).
//
// Run with: npm test

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	nextVersionNumber,
	currentPendingVersion,
	applyApprovalDecision,
	approvalDecisionLabel,
	shapeApprovalHistory,
	approvalDecisionGuard,
	approvalSendGuard,
	APPROVAL_STATUS_PENDING
} from '../src/lib/approvals.js';

const pending = (over = {}) => ({
	id: 'v1',
	deliverable_id: 'd1',
	project_id: 'p1',
	project_file_id: 'f1',
	version_number: 1,
	status: 'pending',
	sent_by: 'agency1',
	created_at: '2026-11-20T10:00:00.000Z',
	decided_by: null,
	decided_at: null,
	...over
});

describe('nextVersionNumber', () => {
	it('starts at 1 for a fresh lineage', () => {
		assert.equal(nextVersionNumber([]), 1);
		assert.equal(nextVersionNumber(), 1);
	});

	it('increments past the highest existing number', () => {
		assert.equal(nextVersionNumber([{ version_number: 1 }, { version_number: 2 }]), 3);
		assert.equal(nextVersionNumber([{ version_number: 3 }, { version_number: 1 }]), 4);
	});

	it('ignores missing or non-numeric numbers', () => {
		assert.equal(nextVersionNumber([{ version_number: null }, {}, { version_number: 'x' }]), 1);
		assert.equal(nextVersionNumber([{ version_number: 2 }, { version_number: null }]), 3);
	});
});

describe('currentPendingVersion', () => {
	it('is null when nothing waits', () => {
		assert.equal(currentPendingVersion([]), null);
		assert.equal(currentPendingVersion([pending({ status: 'approved', decided_by: 'c1', decided_at: '2026-11-20T11:00:00.000Z' })]), null);
	});

	it('returns the highest-numbered pending version', () => {
		const v1 = pending({ id: 'v1', version_number: 1 });
		const v2 = pending({ id: 'v2', version_number: 2 });
		assert.equal(currentPendingVersion([v1, v2])?.id, 'v2');
		assert.equal(currentPendingVersion([v2, v1])?.id, 'v2');
	});
});

describe('applyApprovalDecision', () => {
	it('records an approval on a pending version without mutating the input', () => {
		const v = pending();
		const decided = applyApprovalDecision(v, 'approved', 'client1', '2026-11-20T12:00:00.000Z');
		assert.equal(decided?.status, 'approved');
		assert.equal(decided?.decided_by, 'client1');
		assert.equal(decided?.decided_at, '2026-11-20T12:00:00.000Z');
		assert.equal(v.status, APPROVAL_STATUS_PENDING);
		assert.equal(v.decided_by, null);
	});

	it('records a changes-requested decision', () => {
		const decided = applyApprovalDecision(pending(), 'changes_requested', 'client1', '2026-11-20T12:00:00.000Z');
		assert.equal(decided?.status, 'changes_requested');
	});

	it('refuses to re-decide a decided version', () => {
		const approved = pending({ status: 'approved', decided_by: 'client1', decided_at: '2026-11-20T11:00:00.000Z' });
		assert.equal(applyApprovalDecision(approved, 'changes_requested', 'client1', '2026-11-20T12:00:00.000Z'), null);
		const changes = pending({ status: 'changes_requested', decided_by: 'client1', decided_at: '2026-11-20T11:00:00.000Z' });
		assert.equal(applyApprovalDecision(changes, 'approved', 'client1', '2026-11-20T12:00:00.000Z'), null);
	});

	it('refuses unknown decisions and missing decider/timestamp', () => {
		assert.equal(applyApprovalDecision(pending(), 'maybe', 'client1', '2026-11-20T12:00:00.000Z'), null);
		assert.equal(applyApprovalDecision(pending(), 'pending', 'client1', '2026-11-20T12:00:00.000Z'), null);
		assert.equal(applyApprovalDecision(pending(), 'approved', '', '2026-11-20T12:00:00.000Z'), null);
		assert.equal(applyApprovalDecision(pending(), 'approved', 'client1', ''), null);
		assert.equal(applyApprovalDecision(null, 'approved', 'client1', '2026-11-20T12:00:00.000Z'), null);
	});
});

describe('approvalDecisionLabel', () => {
	it('labels decided states by their decision and pending as awaiting review', () => {
		assert.equal(approvalDecisionLabel('approved'), 'Approved');
		assert.equal(approvalDecisionLabel('changes_requested'), 'Changes requested');
		assert.equal(approvalDecisionLabel('pending'), 'Awaiting review');
	});
});

describe('shapeApprovalHistory', () => {
	it('orders newest first and carries decision, decider and timestamps', () => {
		const rows = [
			pending({ id: 'v1', version_number: 1, title: 'Logo pack', status: 'approved', decided_by: 'client1', decided_at: '2026-11-19T09:00:00.000Z', created_at: '2026-11-18T09:00:00.000Z' }),
			pending({ id: 'v2', version_number: 2, title: 'Logo pack', created_at: '2026-11-20T09:00:00.000Z' })
		];
		const history = shapeApprovalHistory(rows, { client1: 'You' });
		assert.equal(history.length, 2);
		assert.equal(history[0].id, 'v2');
		assert.equal(history[0].versionLabel, 'v2');
		assert.equal(history[0].decisionLabel, 'Awaiting review');
		assert.equal(history[0].deciderLabel, null);
		assert.equal(history[0].sentAt, '2026-11-20T09:00:00.000Z');
		assert.equal(history[1].id, 'v1');
		assert.equal(history[1].decisionLabel, 'Approved');
		assert.equal(history[1].deciderLabel, 'You');
		assert.equal(history[1].decidedAt, '2026-11-19T09:00:00.000Z');
	});

	it('falls back to the file name for the title and to "Client" for an unmapped decider', () => {
		const rows = [
			pending({ id: 'v1', title: null, file_name: 'logo-final.png', status: 'changes_requested', decided_by: 'someone', decided_at: '2026-11-20T09:00:00.000Z' })
		];
		const history = shapeApprovalHistory(rows);
		assert.equal(history[0].title, 'logo-final.png');
		assert.equal(history[0].deciderLabel, 'Client');
		assert.equal(history[0].decisionLabel, 'Changes requested');
	});

	it('handles an empty history', () => {
		assert.deepEqual(shapeApprovalHistory([]), []);
		assert.deepEqual(shapeApprovalHistory(), []);
	});
});

describe('approvalDecisionGuard (authorization)', () => {
	it('allows the project client to decide a pending version of their project', () => {
		assert.equal(approvalDecisionGuard({ role: 'client', version: pending(), projectId: 'p1' }), null);
	});

	it('refuses a non-client actor (studio leg or admin)', () => {
		assert.match(approvalDecisionGuard({ role: 'agency', version: pending(), projectId: 'p1' }) ?? '', /Only the project client/);
		assert.match(approvalDecisionGuard({ role: 'admin', version: pending(), projectId: 'p1' }) ?? '', /Only the project client/);
		assert.match(approvalDecisionGuard({ role: null, version: pending(), projectId: 'p1' }) ?? '', /Only the project client/);
	});

	it('refuses a version from a different project (cross-tenant)', () => {
		const foreign = pending({ project_id: 'p2' });
		assert.match(approvalDecisionGuard({ role: 'client', version: foreign, projectId: 'p1' }) ?? '', /different project/);
	});

	it('refuses a missing version and an already-decided version', () => {
		assert.match(approvalDecisionGuard({ role: 'client', version: null, projectId: 'p1' }) ?? '', /no longer exists/);
		const decided = pending({ status: 'approved', decided_by: 'client1', decided_at: '2026-11-20T11:00:00.000Z' });
		assert.match(approvalDecisionGuard({ role: 'client', version: decided, projectId: 'p1' }) ?? '', /already been decided/);
	});
});

describe('approvalSendGuard (authorization)', () => {
	// Fixture amended 2026-11-20 (approval hardening): the sendable
	// contract now also requires a locked image file (released_at null,
	// image preview metadata) — the guard's released/image refusals are
	// covered in tests/approvals-hardening.test.mjs.
	const vaultFile = (over = {}) => ({ id: 'f1', project_id: 'p1', is_vault: true, deleted_at: null, released_at: null, preview_kind: 'image', content_type: 'image/png', ...over });

	it('allows the studio leg to send a live vault file of the project', () => {
		assert.equal(approvalSendGuard({ role: 'agency', file: vaultFile(), projectId: 'p1' }), null);
		assert.equal(approvalSendGuard({ role: 'admin', file: vaultFile(), projectId: 'p1' }), null);
	});

	it('refuses the client leg and anonymous callers', () => {
		assert.match(approvalSendGuard({ role: 'client', file: vaultFile(), projectId: 'p1' }) ?? '', /Only the owning studio/);
		assert.match(approvalSendGuard({ role: null, file: vaultFile(), projectId: 'p1' }) ?? '', /Only the owning studio/);
	});

	it('refuses a file from a different project (cross-tenant)', () => {
		assert.match(approvalSendGuard({ role: 'agency', file: vaultFile({ project_id: 'p2' }), projectId: 'p1' }) ?? '', /different project/);
	});

	it('refuses non-vault files, trashed files and missing files', () => {
		assert.match(approvalSendGuard({ role: 'agency', file: vaultFile({ is_vault: false }), projectId: 'p1' }) ?? '', /Only vault files/);
		assert.match(approvalSendGuard({ role: 'agency', file: vaultFile({ deleted_at: '2026-11-20T10:00:00.000Z' }), projectId: 'p1' }) ?? '', /no longer exists/);
		assert.match(approvalSendGuard({ role: 'agency', file: null, projectId: 'p1' }) ?? '', /no longer exists/);
	});
});
