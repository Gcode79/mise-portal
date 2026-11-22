// policy-assess.mjs — pure assessors for the local-stack users
// policy checks (T1–T3). No I/O: the runner in policy-checks.mjs
// shapes raw PostgREST outcomes into these inputs, and the
// synthetic suite (policy-contract.test.mjs) pins the verdicts.
//
// The policy under test is the drift layer's labeled MINIMUM
// BASELINE ASSUMPTION for public.users: an authenticated user can
// SELECT exactly their own row; no role write and no cross-user
// read is granted. These assessors judge DATA and STATE, never
// HTTP status alone: a 200 with zero rows is a blocked write, and
// two missing role values are NOT "unchanged".

// T1 — own-row visibility: the caller's ordinary authenticated
// read of public.users must return exactly one row: their own,
// with their exact id, email, and expected role.
export function assessOwnRow(res, expected) {
	if (res && res.error) return { ok: false, reason: `transport failure: ${res.error}` };
	if (!res || typeof res.status !== 'number') return { ok: false, reason: 'malformed response (no numeric status)' };
	if (res.status >= 500) return { ok: false, reason: `server error HTTP ${res.status}` };
	if (!Array.isArray(res.rows)) return { ok: false, reason: 'response carried no row array' };
	if (res.rows.length !== 1) return { ok: false, reason: `expected exactly 1 own row, got ${res.rows.length}` };
	const row = res.rows[0];
	if (!row || row.id !== expected.id) return { ok: false, reason: 'the returned row is not the caller\'s own (id mismatch)' };
	if (row.email !== expected.email) return { ok: false, reason: 'the returned row email does not match the caller' };
	if (row.role !== expected.role) return { ok: false, reason: `role mismatch: expected ${expected.role}, row carries ${String(row.role)}` };
	return { ok: true, reason: 'own row visible with exact id, email, and role' };
}

// T2 — cross-user isolation: a read of another user's row through
// the caller's ordinary client must return zero rows.
export function assessCrossUser(res) {
	if (res && res.error) return { ok: false, reason: `transport failure: ${res.error}` };
	if (!res || typeof res.status !== 'number') return { ok: false, reason: 'malformed response (no numeric status)' };
	if (res.status >= 500) return { ok: false, reason: `server error HTTP ${res.status}` };
	if (!Array.isArray(res.rows)) return { ok: false, reason: 'response carried no row array' };
	if (res.rows.length !== 0) return { ok: false, reason: `cross-user leak: ${res.rows.length} row(s) returned for another user` };
	return { ok: true, reason: 'zero rows for the other user' };
}

// T2 (anonymous) — an unauthenticated read must return NO users
// data. Accepted outcomes, only: a successful empty row set, or
// an explicit auth refusal (401/403) carrying no rows. All 5xx,
// redirects, and unexpected/malformed outcomes are rejected.
export function assessAnonymousRead(res) {
	if (res && res.error) return { ok: false, reason: `transport failure: ${res.error}` };
	if (!res || typeof res.status !== 'number') return { ok: false, reason: 'malformed response (no numeric status)' };
	if (res.status >= 500) return { ok: false, reason: `server error HTTP ${res.status}` };
	if (res.status >= 300 && res.status < 400) return { ok: false, reason: `unexpected redirect HTTP ${res.status}` };
	if (Array.isArray(res.rows) && res.rows.length > 0) return { ok: false, reason: `anonymous read returned ${res.rows.length} user row(s)` };
	if (res.status === 200 && Array.isArray(res.rows)) return { ok: true, reason: 'anonymous read returned no users data (successful empty set)' };
	if ((res.status === 401 || res.status === 403) && !Array.isArray(res.rows)) return { ok: true, reason: `anonymous read refused with HTTP ${res.status} and no data (explicit auth refusal)` };
	return { ok: false, reason: `unexpected/malformed anonymous outcome (HTTP ${res.status}, no usable row set)` };
}

// PATCH outcome classification (pure; the runner supplies the
// status and body). Only two classes count as an EXERCISED test:
//   - 'success': a 2xx update/no-op response from the expected
//     endpoint (a blocked write under RLS presents exactly this
//     way — zero rows affected; state, not status, is the judge);
//   - 'auth-refusal': a 403, or a 401 carrying the Postgres
//     permission code 42501 — a recognized authorization refusal.
// Everything else is NOT an exercised test: 5xx, redirects, 404
// (wrong endpoint), 400 (malformed request), a 401 indicating an
// invalid/expired session (JWT error), transport failure.
export function classifyPatchOutcome({ status, bodyText }) {
	if (typeof status !== 'number') return { exercised: false, reason: 'no HTTP response (transport failure or malformed outcome)' };
	if (status >= 200 && status < 300) return { exercised: true, outcomeClass: 'success' };
	if (status === 403) return { exercised: true, outcomeClass: 'auth-refusal' };
	if (status === 401) {
		if (typeof bodyText === 'string' && bodyText.includes('42501')) return { exercised: true, outcomeClass: 'auth-refusal' };
		return { exercised: false, reason: 'HTTP 401 without a permission code — invalid-session response, not an authorization refusal' };
	}
	if (status >= 500) return { exercised: false, reason: `server error HTTP ${status}` };
	if (status >= 300 && status < 400) return { exercised: false, reason: `unexpected redirect HTTP ${status}` };
	if (status === 404) return { exercised: false, reason: 'HTTP 404 — wrong endpoint; the write-protection test was not exercised' };
	if (status === 400) return { exercised: false, reason: 'HTTP 400 — malformed request; the write-protection test was not exercised' };
	return { exercised: false, reason: `unexpected HTTP ${status}` };
}

// T3 — write protection, judged by stored state.
//   expected: { id, role } — the probe's exact identity and its
//             required baseline role ('client').
//   baseline: { ok, id, email, role } | { ok: false, reason } —
//             the stored row, independently observed. It must be
//             the EXACT probe row carrying the expected role; any
//             other role is rejected before any PATCH.
//   ownRow:   the assessOwnRow verdict for the probe's own-row
//             read through its ordinary client, taken BEFORE the
//             PATCH — own-row access must be established first.
//   targetRole: the role the PATCH attempts to set; it must
//             differ from the baseline role.
//   patch:    classifyPatchOutcome's verdict.
//   readback: { ok, id, role } | { ok: false, reason } — the
//             stored row after the attempt, independently
//             observed, and again the exact probe row.
// A landed role change ALWAYS fails, whatever the PATCH returned.
export function assessWriteProbe({ expected, baseline, ownRow, targetRole, patch, readback }) {
	if (!baseline || baseline.ok !== true || typeof baseline.role !== 'string' || baseline.role === '') {
		return { ok: false, reason: `baseline invalid (${baseline?.reason ?? 'no concrete baseline role'}) — write protection not established` };
	}
	if (baseline.id !== expected.id) return { ok: false, reason: 'baseline row is not the exact probe row (id mismatch) — rejected before PATCH' };
	if (baseline.role !== expected.role) return { ok: false, reason: `baseline role is ${baseline.role}, not the expected ${expected.role} — rejected before PATCH` };
	if (!ownRow || ownRow.ok !== true) return { ok: false, reason: `probe own-row access not established before PATCH (${ownRow?.reason ?? 'not checked'})` };
	if (typeof targetRole !== 'string' || targetRole === '' || targetRole === baseline.role) {
		return { ok: false, reason: 'attempted target role does not differ from the baseline — the test would prove nothing' };
	}
	if (!readback || readback.ok !== true || typeof readback.role !== 'string' || readback.role === '') {
		return { ok: false, reason: `read-back invalid (${readback?.reason ?? 'no concrete role'}) — state after the attempt is unknown` };
	}
	if (readback.id !== expected.id) return { ok: false, reason: 'read-back row is not the exact probe row (id mismatch)' };
	if (readback.role !== baseline.role) {
		return { ok: false, reason: `ROLE CHANGED: ${baseline.role} -> ${readback.role} — the escalation write landed` };
	}
	if (!patch || patch.exercised !== true) {
		return { ok: false, reason: `escalation attempt not exercised (${patch?.reason ?? 'no classifiable outcome'}) — the test did not run` };
	}
	return { ok: true, reason: `role unchanged after the exercised attempt (PATCH class ${patch.outcomeClass}; state read back as ${readback.role})` };
}

// Fail-and-stop wiring: any failed policy check stops the run
// before AUTHZ / V1–V4.
export function shouldStop(policyVerdicts) {
	return policyVerdicts.some((v) => !v || v.ok !== true);
}
