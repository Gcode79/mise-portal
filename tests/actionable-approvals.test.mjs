import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	actionablePendingApprovals,
	approvalDecisionGuard,
	shapeApprovalHistory
} from '../src/lib/approvals.js';
import { getClientActionState } from '../src/lib/clientPortal.js';

// Shaped pending entries, exactly as the project load produces
// them: a trashed or missing file arrives with null file fields
// (previewable false, fileReleasedAt null); a released file
// carries fileReleasedAt; a locked image is previewable.
const locked = { id: 'v-locked', status: 'pending', previewable: true, fileReleasedAt: null, title: 'Menu photo' };
const locked2 = { id: 'v-locked-2', status: 'pending', previewable: true, fileReleasedAt: null, title: 'Storefront' };
const released = { id: 'v-orphan-rel', status: 'pending', previewable: true, fileReleasedAt: '2026-11-22T10:26:47Z', title: 'Menu photo' };
const trashed = { id: 'v-orphan-trash', status: 'pending', previewable: false, fileReleasedAt: null, title: null };

test('1. pending version on a locked valid file remains actionable', () => {
	assert.deepEqual(actionablePendingApprovals([locked]).map((v) => v.id), ['v-locked']);
	const s = getClientActionState([], [], [], actionablePendingApprovals([locked]));
	assert.equal(s.type, 'approval');
	assert.equal(s.action, 'review');
	assert.match(s.text, /^Review and approve/);
});

test('2. pending version on a released file is not an actionable prompt or count', () => {
	assert.deepEqual(actionablePendingApprovals([released]), []);
	const s = getClientActionState([], [], [], actionablePendingApprovals([released]));
	assert.equal(s.type, 'caught-up');
});

test('3. pending version on a trashed file is not an actionable prompt or count', () => {
	assert.deepEqual(actionablePendingApprovals([trashed]), []);
	const s = getClientActionState([], [], [], actionablePendingApprovals([trashed]));
	assert.equal(s.type, 'caught-up');
});

test('4. mixed pendings: card counts and labels only the actionable subset', () => {
	const subset = actionablePendingApprovals([released, locked, trashed, locked2]);
	assert.deepEqual(subset.map((v) => v.id), ['v-locked', 'v-locked-2']);
	const s = getClientActionState([], [], [], subset);
	assert.equal(s.type, 'approval');
	assert.ok(s.text.includes('1 of 2 waiting'));
	assert.ok(s.text.includes(': Menu photo'));
});

test('5. deciding the final actionable version clears the prompt while the orphan stays stored pending', () => {
	// Stored rows after the decision: the actionable version is
	// decided; the released file's version is still pending.
	const storedAfter = [
		{ ...locked, status: 'approved' },
		released
	];
	const shapedPendingAfter = storedAfter.filter((v) => v.status === 'pending');
	const s = getClientActionState([], [], [], actionablePendingApprovals(shapedPendingAfter));
	assert.equal(s.type, 'caught-up');
	assert.equal(shapedPendingAfter.length, 1);
	assert.equal(shapedPendingAfter[0].id, 'v-orphan-rel');
});

test('6. orphaned version status and history remain unchanged', () => {
	const rows = [
		{ id: 'v-orphan-rel', deliverable_id: 'd1', project_id: 'p1', project_file_id: 'f1', version_number: 2, status: 'pending', title: 'Menu photo', created_at: '2026-11-22T10:25:00Z', decided_by: null, decided_at: null }
	];
	const history = shapeApprovalHistory(rows, {});
	assert.equal(history.length, 1);
	assert.equal(history[0].status, 'pending');
	assert.equal(history[0].decisionLabel, 'Awaiting review');
	assert.equal(rows[0].status, 'pending');
});

test('7. a stale-page decision after release or trash is still refused by the guard', () => {
	const version = { id: 'v1', project_id: 'p1', status: 'pending' };
	assert.equal(
		approvalDecisionGuard({ role: 'client', version, projectId: 'p1', file: { released_at: '2026-11-22T10:26:47Z', deleted_at: null, preview_kind: 'image' } }),
		'That file has already been released.'
	);
	assert.equal(
		approvalDecisionGuard({ role: 'client', version, projectId: 'p1', file: { released_at: null, deleted_at: '2026-11-22T10:27:00Z', preview_kind: 'image' } }),
		'That file no longer exists.'
	);
	assert.equal(
		approvalDecisionGuard({ role: 'client', version, projectId: 'p1', file: null }),
		'That file no longer exists.'
	);
});

test('8. invoice/contract priority and legacy callers are unchanged', () => {
	const actionable = actionablePendingApprovals([locked]);
	const inv = getClientActionState([{ id: 'i1', status: 'sent', amount_cents: 50000 }], [], [], actionable);
	assert.equal(inv.type, 'invoice');
	const con = getClientActionState([], [{ id: 'c1', status: 'sent' }], [], actionable);
	assert.equal(con.type, 'contract');
	const legacy = getClientActionState([], [], []);
	assert.equal(legacy.type, 'caught-up');
});
