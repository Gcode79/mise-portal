// vphase-contract.test.mjs — contract tests for the failure-safe
// V-phase helpers (vphase.mjs). Covers the attempt-5 failure
// shapes: failure envelopes over HTTP 200, missing/ambiguous
// version rows, the removed resend fallback, exceptions during
// execution, results finalization, the allowlisted action
// metadata, and the preview check's independence from the
// version row. Run: node --test verification/vphase-contract.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stringify as devalueStringify } from 'devalue';
import {
	scrubText,
	completePlanned,
	assessAction,
	actionMeta,
	sendSucceeded,
	decideSucceeded,
	singleVersion,
	pendingCount,
	notRunRecord,
	previewPrerequisites,
	buildResults
} from './vphase.mjs';

const fakeRes = (transportStatus, envelope) => ({
	status: transportStatus,
	json: async () => envelope
});
const successRes = (data) => fakeRes(200, { type: 'success', status: 200, data: devalueStringify(data) });

test('a failure envelope over HTTP 200 is a failed action, with its envelope status preserved', async () => {
	const res = fakeRes(200, { type: 'failure', status: 500, data: devalueStringify({ error: 'Could not prepare that deliverable for approval.', approvalFailed: true }) });
	const a = await assessAction(res, 'sendForApproval');
	assert.equal(a.ok, false);
	assert.equal(a.meta.status, 500);
	assert.equal(a.meta.classification, 'failure-server');
});

test('a 403 failure envelope classifies as failure-client (a gate/guard refusal)', async () => {
	const res = fakeRes(200, { type: 'failure', status: 403, data: devalueStringify({ error: 'You need an active subscription.' }) });
	const a = await assessAction(res, 'sendForApproval');
	assert.equal(a.ok, false);
	assert.equal(a.meta.classification, 'failure-client');
});

test('an unreadable action response fails closed as unreadable, never throws', async () => {
	const res = { status: 200, json: async () => { throw new Error('not json'); } };
	const a = await assessAction(res, 'sendForApproval');
	assert.equal(a.ok, false);
	assert.equal(a.meta.classification, 'unreadable');
});

test('a success envelope requires the semantic send fields, not just type success', async () => {
	const good = await assessAction(successRes({ success: true, approvalSent: true, versionId: 'v-1', versionNumber: 1 }), 'sendForApproval');
	assert.equal(good.ok, true);
	assert.equal(sendSucceeded(good.data), true);
	const hollow = await assessAction(successRes({ success: true }), 'sendForApproval');
	assert.equal(hollow.ok, true);
	assert.equal(sendSucceeded(hollow.data), false);
});

test('decide semantics bind to the exact version decided', async () => {
	const a = await assessAction(successRes({ success: true, approvalDecision: 'approved', versionId: 'v-1' }), 'decideApproval');
	assert.equal(decideSucceeded(a.data, 'v-1'), true);
	assert.equal(decideSucceeded(a.data, 'v-2'), false);
});

test('action metadata is allowlisted: no envelope data can leak into it', async () => {
	const res = successRes({ success: true, approvalSent: true, versionId: 'v-1', signedUrl: 'https://storage.invalid/object/sign/x?token=SECRET', token: 'SECRET' });
	const a = await assessAction(res, 'sendForApproval');
	assert.deepEqual(Object.keys(a.meta).sort(), ['action', 'classification', 'status', 'type']);
	assert.equal(JSON.stringify(a.meta).includes('SECRET'), false);
	assert.equal(JSON.stringify(a.meta).includes('signedUrl'), false);
});

test('missing version rows yield no usable version', () => {
	assert.equal(singleVersion([]), null);
	assert.equal(pendingCount([]), 0);
});

test('ambiguous version rows yield no usable version', () => {
	assert.equal(singleVersion([{ id: 'a' }, { id: 'b' }]), null);
	assert.equal(pendingCount([{ id: 'a' }, { id: 'b' }]), 2);
});

test('exactly one version row is usable', () => {
	assert.deepEqual(singleVersion([{ id: 'a' }]), { id: 'a' });
});

test('the resend path has no fallback to a prior version', () => {
	// singleVersion takes exactly one argument — the fresh rows.
	// There is no parameter through which an earlier (possibly
	// already-decided) version could be substituted.
	assert.equal(singleVersion.length, 1);
	const priorVersion = { id: 'v-old', status: 'approved' };
	assert.equal(singleVersion([]), null);
	assert.notEqual(singleVersion([]), priorVersion);
});

test('an exception during execution still finalizes: records preserved, exception appended, exit nonzero', () => {
	const executed = [
		{ id: 'V1', check: 'studio sends the locked image for approval', pass: false, detail: 'envelope failure/403' },
		{ id: 'V1', check: 'the approval image URL serves a downscaled preview, never the original bytes', pass: false, detail: 'sha differs: false' }
	];
	const { payload, exitCode } = buildResults({ results: executed, actionEvidence: [], exception: new TypeError("Cannot read properties of undefined (reading 'id')") });
	assert.equal(exitCode, 1);
	assert.equal(payload.results.length, 3);
	assert.deepEqual(payload.results.slice(0, 2), executed);
	assert.equal(payload.results[2].pass, false);
	assert.match(payload.results[2].detail, /TypeError/);
});

test('results finalization: all-pass exits 0; any failure or NOT RUN exits nonzero', () => {
	const okRun = buildResults({ results: [{ id: 'V1', check: 'x', pass: true, detail: '' }] });
	assert.equal(okRun.exitCode, 0);
	const failed = buildResults({ results: [{ id: 'V1', check: 'x', pass: false, detail: '' }] });
	assert.equal(failed.exitCode, 1);
	const withNotRun = buildResults({ results: [{ id: 'V1', check: 'x', pass: true, detail: '' }, notRunRecord('V1', 'y', 'no version row')] });
	assert.equal(withNotRun.exitCode, 1);
	assert.equal(withNotRun.payload.results[1].notRun, true);
});

test('NOT RUN records are marked, not-passed, and carry the reason', () => {
	const r = notRunRecord('V4', 'legacy approve succeeds', 'no single pending version row from the V1 send');
	assert.equal(r.pass, false);
	assert.equal(r.notRun, true);
	assert.match(r.detail, /^NOT RUN — /);
});

test('the preview check prerequisites are version-independent', () => {
	// previewPrerequisites takes exactly one argument — the
	// file's state row. No version state can gate it.
	assert.equal(previewPrerequisites.length, 1);
	assert.equal(previewPrerequisites({ released_at: null }), true);
	assert.equal(previewPrerequisites({ released_at: '2026-11-22T00:00:00Z' }), false);
	assert.equal(previewPrerequisites(null), false);
});

test('actionMeta classifies the envelope families', () => {
	assert.equal(actionMeta('a', { type: 'success', status: 200 }).classification, 'success');
	assert.equal(actionMeta('a', { type: 'failure', status: 500 }).classification, 'failure-server');
	assert.equal(actionMeta('a', { type: 'failure', status: 404 }).classification, 'failure-client');
	assert.equal(actionMeta('a', null).classification, 'unreadable');
});

test('planned completion: unrecorded planned assertions are appended as NOT RUN', () => {
	const planned = [
		{ id: 'AUTH', check: 'auth record' },
		{ id: 'POLICY', check: 'T1 users-policy check' },
		{ id: 'V1', check: 'studio sends the locked image for approval' }
	];
	const results = [{ id: 'AUTH', check: 'auth record', pass: false, detail: 'boom' }];
	const missing = completePlanned(results, planned, 'not reached before finalization');
	assert.equal(missing.length, 2);
	assert.ok(missing.every((r) => r.notRun === true && r.pass === false));
	assert.deepEqual(missing.map((r) => r.check), ['T1 users-policy check', 'studio sends the locked image for approval']);
});

test('planned completion: a fully recorded plan appends nothing and alters nothing', () => {
	const planned = [{ id: 'V1', check: 'x' }];
	const results = [{ id: 'V1', check: 'x', pass: true, detail: '' }];
	assert.deepEqual(completePlanned(results, planned, 'not reached'), []);
});

test('planned completion: NOT RUN never counts as a pass in the finalized results', () => {
	const planned = [{ id: 'AUTH', check: 'a' }, { id: 'V1', check: 'b' }];
	const results = [{ id: 'AUTH', check: 'a', pass: true, detail: '' }];
	const all = [...results, ...completePlanned(results, planned, 'not reached before finalization')];
	const { payload, exitCode } = buildResults({ results: all });
	assert.equal(payload.passed, 1);
	assert.equal(payload.total, 2);
	assert.equal(exitCode, 1);
});

test('planned completion matches on id + check, not on check alone', () => {
	const planned = [{ id: 'V4', check: 'same name' }, { id: 'V1', check: 'same name' }];
	const results = [{ id: 'V1', check: 'same name', pass: true, detail: '' }];
	const missing = completePlanned(results, planned, 'r');
	assert.equal(missing.length, 1);
	assert.equal(missing[0].id, 'V4');
});

test('scrubText removes signed-URL queries and JWTs from free text, keeping pathnames', () => {
	const dirty = 'fetch failed for http://127.0.0.1:54321/storage/v1/render/image/sign/b/f.png?token=eyJhbGciOiJIUzI1NiJ9.eyJ0cmFuc2Zvcm1hdGlvbnMiOiJoZWlnaHQ6MTAyNCJ9.signaturepart123456 and more';
	const clean = scrubText(dirty);
	assert.equal(clean.includes('eyJ'), false);
	assert.equal(clean.includes('token='), false);
	assert.match(clean, /\/storage\/v1\/render\/image\/sign\/b\/f\.png\?<redacted-query>/);
});

test('scrubText leaves ordinary text and bare pathnames untouched', () => {
	assert.equal(scrubText('HTTP 500 at /project/abc — designed denial'), 'HTTP 500 at /project/abc — designed denial');
});

test('buildResults scrubs exception messages before recording them', () => {
	const err = new Error('GET http://127.0.0.1:54321/storage/v1/object/sign/b/f.png?token=eyJhbGciOiJIUzI1NiJ9.eyJ4IjoxfQ.signature123456 failed');
	const { payload } = buildResults({ results: [], exception: err });
	assert.equal(payload.results[0].detail.includes('eyJ'), false);
	assert.equal(payload.results[0].detail.includes('token='), false);
});
