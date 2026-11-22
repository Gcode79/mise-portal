// tests/client-action-approval-states.test.mjs
//
// Focused tests for the approval branch of getClientActionState
// (migration 066 action-card surfacing), against the candidate
// implementation: main's helper plus the optional `approvals`
// parameter. Coverage required by the revised-candidate scope:
//   - existing callers without approvals retain their behavior;
//   - a pending approval produces the review action;
//   - invoice and contract keep their higher priorities;
//   - no ACTIONABLE pending approval preserves caught-up;
//   - the action destination matches the rendered approval
//     block (link '#vault', the page's click mapping to the
//     vault tab, and the approval block's presence there).
// The 16-task concurrency group is covered by
// tests/perf-loads.test.mjs (approvalsTask expectation).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getClientActionState } from '../src/lib/clientPortal.js';

const pending = { id: 'v1', status: 'pending', title: 'Menu board', versionNumber: 2 };
const decided = { id: 'v0', status: 'approved', title: 'Old board', versionNumber: 1 };

test('existing callers: 3-arg behavior is unchanged (invoice)', () => {
	const r = getClientActionState([{ status: 'sent', amount_cents: 5000 }], [], []);
	assert.equal(r.type, 'invoice');
	assert.equal(r.link, '#invoices');
});

test('existing callers: 3-arg behavior is unchanged (contract)', () => {
	const r = getClientActionState([], [{ status: 'sent' }], []);
	assert.equal(r.type, 'contract');
	assert.equal(r.link, '#agreements');
});

test('existing callers: 3-arg behavior is unchanged (caught-up), and an empty approvals list is identical', () => {
	const legacy = getClientActionState([], [], []);
	const withEmpty = getClientActionState([], [], [], []);
	assert.deepEqual(withEmpty, legacy);
	assert.equal(legacy.type, 'caught-up');
	assert.equal(legacy.link, null);
});

test('pending approval produces the review action naming title and version', () => {
	const r = getClientActionState([], [], [], [pending]);
	assert.equal(r.type, 'approval');
	assert.equal(r.action, 'review');
	assert.equal(r.link, '#vault');
	assert.match(r.text, /Review and approve/);
	assert.match(r.text, /Menu board/);
	assert.match(r.text, /v2/);
});

test('multiple pending approvals are counted in the text', () => {
	const r = getClientActionState([], [], [], [pending, { ...pending, id: 'v2' }]);
	assert.equal(r.type, 'approval');
	assert.match(r.text, /1 of 2 waiting/);
});

test('invoice keeps priority over a pending approval', () => {
	const r = getClientActionState([{ status: 'overdue', amount_cents: 5000 }], [], [], [pending]);
	assert.equal(r.type, 'invoice');
});

test('contract keeps priority over a pending approval', () => {
	const r = getClientActionState([], [{ status: 'sent' }], [], [pending]);
	assert.equal(r.type, 'contract');
});

test('no actionable pending approval preserves caught-up: decided versions only', () => {
	const r = getClientActionState([], [], [], [decided, { ...decided, id: 'v9', status: 'changes_requested' }]);
	assert.equal(r.type, 'caught-up');
	assert.equal(r.link, null);
});

test('no actionable pending approval preserves caught-up: nullish entries are ignored', () => {
	const r = getClientActionState([], [], [], [null, undefined, {}]);
	assert.equal(r.type, 'caught-up');
});

test('destination matches the rendered approval block', () => {
	const r = getClientActionState([], [], [], [pending]);
	assert.equal(r.link, '#vault');
	const page = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
	// the card click maps '#vault' to the vault tab…
	assert.match(page, /clientActionState\.link === '#vault'\) activeTab = 'vault'/);
	// …the call site feeds the helper the load's ACTIONABLE pending
	// projection (v3: released/trashed orphans can never prompt)…
	assert.match(page, /getClientActionState\(data\.invoices \?\? \[\], data\.contracts \?\? \[\], data\.vaultFiles \?\? \[\], data\.actionableApprovals \?\? \[\]\)/);
	// …and the approval block renders those same pending approvals
	// with the decision forms (the destination's content).
	assert.match(page, /data\.pendingApprovals \?\? \[\] as p/);
	assert.match(page, /action="\?\/decideApproval"/);
});
