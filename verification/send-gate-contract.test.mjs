// send-gate-contract.test.mjs — focused tests for the attempt-5
// send-path trace (Part 2 of the correction package).
//
// What they prove, locally and without a stack:
//  1. The fixture-shaped studio profile (role 'agency',
//     subscription_status at its migration default 'none') is
//     refused by the candidate's own studio write-access policy —
//     the gate the attempt-5 send hit inside requireStudioManage,
//     whose fail(403) branch logs nothing (accounting for the
//     absent console.error on that path).
//  2. A production-shaped studio profile (active / trialing)
//     passes the same gate — the gate is not a candidate defect.
//  3. The approval send guard passes the fixture file on every
//     leg — the guard was not the blocker either.
//  4. The design intent for the anchored-deliverable insert is
//     pinned: the action's insert omits file_url, and migration
//     066's compatibility section is what makes that insert
//     schema-compatible against the production-shaped table
//     (file_url required only for UNANCHORED rows). A future
//     "fix" that inserts a placeholder/public file_url fails
//     this test.
// Run: node --test verification/send-gate-contract.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { studioWriteAccess } from '../src/lib/subscription.js';
import { approvalSendGuard } from '../src/lib/approvals.js';

test('the fixture-shaped studio (subscription_status default none) is refused write access', () => {
	const access = studioWriteAccess({ role: 'agency', subscription_status: 'none', subscription_past_due_since: null, trial_ends_at: null });
	assert.equal(access.allowed, false);
	assert.match(access.message, /active subscription/);
});

test('a missing subscription_status reads as none and is refused', () => {
	const access = studioWriteAccess({ role: 'agency' });
	assert.equal(access.allowed, false);
	assert.equal(access.status, 'none');
});

test('a production-shaped studio (active) passes the write-access gate', () => {
	assert.equal(studioWriteAccess({ role: 'agency', subscription_status: 'active' }).allowed, true);
});

test('a production-shaped studio (trialing, no local end date) passes the gate', () => {
	assert.equal(studioWriteAccess({ role: 'agency', subscription_status: 'trialing', trial_ends_at: null }).allowed, true);
});

test('an admin passes regardless of subscription state', () => {
	assert.equal(studioWriteAccess({ role: 'admin', subscription_status: 'none' }).allowed, true);
});

test('the send guard passes the fixture file on every leg', () => {
	const file = { id: 'f-1', project_id: 'p-1', is_vault: true, deleted_at: null, released_at: null, preview_kind: 'image', content_type: 'image/png' };
	assert.equal(approvalSendGuard({ role: 'agency', file, projectId: 'p-1' }), null);
});

test('the send guard (not the subscription gate) is what stops a released file', () => {
	const file = { id: 'f-1', project_id: 'p-1', is_vault: true, deleted_at: null, released_at: '2026-11-22T00:00:00Z', preview_kind: 'image', content_type: 'image/png' };
	assert.match(approvalSendGuard({ role: 'agency', file, projectId: 'p-1' }), /already been released/);
});

test('design intent pinned: the anchored insert omits file_url and 066 carries the compat section', () => {
	const action = readFileSync(new URL('../src/routes/project/[id]/+page.server.js', import.meta.url), 'utf8');
	const insertBlock = action.slice(action.indexOf(".from('deliverables')\n\t\t\t\t.insert("), action.indexOf(".from('deliverables')\n\t\t\t\t.insert(") + 220);
	assert.match(insertBlock, /project_file_id: file\.id/);
	assert.equal(insertBlock.includes('file_url'), false, 'anchored insert must not carry a file_url value');
	const m066 = readFileSync(new URL('../migrations/066_deliverable_versions.sql', import.meta.url), 'utf8');
	assert.match(m066, /deliverables_file_url_required_unless_anchored/);
	assert.match(m066, /alter column file_url drop not null/);
});
