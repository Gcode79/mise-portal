// vphase.mjs — failure-safe helpers for the V1–V4 observations.
//
// Attempt 5's lesson, in code: a SvelteKit action result arrives
// as an envelope ({type, status, data}) — a fail(500) rides over
// HTTP 200 — so a transport-status check cannot see the app
// refusing. And an unchecked `pending[0]` dereference killed the
// run before results.json was written, losing the structured
// record. These helpers make the V-phases (a) judge actions by
// their envelopes, (b) guard every dependent mutation on a
// single valid version row, and (c) always finalize structured
// results. Pure and unit-tested (vphase-contract.test.mjs).

import { readActionResult } from './action-result.mjs';

// Allowlisted action metadata ONLY: the action's name, the
// envelope's type and status, and a coarse classification. The
// envelope's data — which can carry ids, URLs, or anything the
// action returns — is never copied into the metadata.
export function actionMeta(action, envelope) {
	const type = envelope?.type ?? 'unreadable';
	const status = typeof envelope?.status === 'number' ? envelope.status : null;
	let classification = 'unreadable';
	if (type === 'success') classification = 'success';
	else if (type === 'failure' && status !== null && status >= 500) classification = 'failure-server';
	else if (type === 'failure' && status !== null && status >= 400) classification = 'failure-client';
	else if (type === 'failure') classification = 'failure-other';
	return { action, type, status, classification };
}

// Read an action response's envelope without throwing. Returns
// { ok, meta, data } — ok is true only for a success envelope.
// An unreadable or unexpected envelope is a failed action with
// classification 'unreadable', never an exception.
export async function assessAction(res, action) {
	try {
		const r = await readActionResult(res, action);
		return { ok: r.type === 'success', meta: actionMeta(action, r), data: r.data };
	} catch {
		return { ok: false, meta: actionMeta(action, null), data: null };
	}
}

// Semantic success fields for the send action (src: the action
// returns { success: true, approvalSent: true, versionId,
// versionNumber } — anything less is not a completed send).
export function sendSucceeded(data) {
	return !!data && data.success === true && data.approvalSent === true && typeof data.versionId === 'string';
}

// Semantic success fields for the decide action ({ success:
// true, approvalDecision, versionId } for THIS version).
export function decideSucceeded(data, versionId) {
	return !!data && data.success === true && data.approvalDecision === 'approved' && data.versionId === versionId;
}

// A dependent step may use a version row only when the pending
// set is exactly one row. Zero (never created / already decided)
// and ambiguous (more than one) both yield null. There is no
// fallback to any earlier version — this function takes no
// prior-version parameter by design.
export function singleVersion(rows) {
	return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
}

export function pendingCount(rows) {
	return Array.isArray(rows) ? rows.length : -1;
}

// A record for an assertion that could not run because a
// genuine prerequisite was absent. Counts as not-passed in the
// results file (the run did not verify it) and in the exit code.
export function notRunRecord(id, check, reason) {
	return { id, check, pass: false, notRun: true, detail: `NOT RUN — ${reason}` };
}

// The preview byte/transform check needs only: an entitled
// session (established by AUTH), the file's identity (from the
// fixtures), and the file still locked (read back from state).
// It does NOT need a version row, so it stays executable when
// the send path failed. Takes no version argument by design.
export function previewPrerequisites(fileRow) {
	return !!fileRow && fileRow.released_at === null;
}

// Planned-assertion completion: every planned assertion ends
// with an explicit state. Any planned (id, check) pair with no
// record yet — because an earlier phase failed or the run never
// reached it — is appended as NOT RUN. Existing records are
// never altered or duplicated. Matching is by id + check name,
// the same pair record() writes.
export function completePlanned(results, planned, reason) {
	const have = new Set(results.map((r) => `${r.id}\n${r.check}`));
	const missing = [];
	for (const entry of planned) {
		if (!have.has(`${entry.id}\n${entry.check}`)) missing.push(notRunRecord(entry.id, entry.check, reason));
	}
	return missing;
}

// Scrub free text (exception messages, foreign error strings)
// before it is recorded or printed: URL query strings and JWT
// shapes are removed, so an error that embeds a signed URL can
// never carry its token into published evidence. Pathnames are
// preserved — they are the useful diagnostic.
export function scrubText(text) {
	return String(text)
		.replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '<redacted-jwt>')
		.replace(/((?:https?|postgres(?:ql)?):\/\/[^\s?"'<>]+)\?[^\s"'<>]*/g, '$1?<redacted-query>');
}

// Build the results payload + exit code. Executed records are
// preserved verbatim; an exception, when present, is appended
// as a failed record. Exit 0 requires every record passed and
// no NOT RUN and no exception.
export function buildResults({ results, actionEvidence = [], exception = null }) {
	const all = [...results];
	if (exception) {
		all.push({
			id: 'V',
			check: 'V-phase execution completed without an unhandled exception',
			pass: false,
			detail: `${exception?.name || 'Error'}: ${scrubText(exception?.message || String(exception)).slice(0, 300)}`
		});
	}
	const passed = all.filter((r) => r.pass).length;
	const exitCode = passed === all.length && !exception ? 0 : 1;
	return {
		payload: { passed, total: all.length, results: all, actionEvidence },
		exitCode
	};
}
