// policy-contract.test.mjs — synthetic controls for the T1–T3
// policy assessors and the fail-and-stop wiring. No stack, no
// network: shaped outcomes only.
// Run: node verification/policy-contract.test.mjs
import { assessOwnRow, assessCrossUser, assessAnonymousRead, assessWriteProbe, classifyPatchOutcome, shouldStop } from './policy-assess.mjs';

let total = 0, passed = 0;
const failures = [];
function check(name, cond, extra = '') {
	total++;
	if (cond) { passed++; console.log(`ok ${total} - ${name}`); }
	else { failures.push(name); console.log(`NOT OK ${total} - ${name} ${extra}`); }
}
const expectOk = (name, v) => check(name, v.ok === true, `— got ${JSON.stringify(v)}`);
const expectFail = (name, v, part) => check(name, v.ok === false && (!part || v.reason.includes(part)), `— got ${JSON.stringify(v)}`);

const ME = { id: 'u1', email: 'a@verify.test', role: 'agency' };
const ownRow = { id: 'u1', email: 'a@verify.test', role: 'agency' };

// ── T1 own-row ──────────────────────────────────────────────────
expectOk('T1: exact own row passes', assessOwnRow({ status: 200, rows: [ownRow] }, ME));
expectFail('T1: zero rows fails', assessOwnRow({ status: 200, rows: [] }, ME), 'exactly 1');
expectFail('T1: two rows fails', assessOwnRow({ status: 200, rows: [ownRow, ownRow] }, ME), 'exactly 1');
expectFail('T1: wrong id fails', assessOwnRow({ status: 200, rows: [{ ...ownRow, id: 'u2' }] }, ME), 'not the caller');
expectFail('T1: wrong email fails', assessOwnRow({ status: 200, rows: [{ ...ownRow, email: 'b@verify.test' }] }, ME), 'email');
expectFail('T1: wrong role fails', assessOwnRow({ status: 200, rows: [{ ...ownRow, role: 'client' }] }, ME), 'role mismatch');
expectFail('T1: 500 fails', assessOwnRow({ status: 500, rows: [] }, ME), 'server error');
expectFail('T1: transport failure fails', assessOwnRow({ error: 'boom' }, ME), 'transport');
expectFail('T1: malformed (no rows array) fails', assessOwnRow({ status: 200, rows: null }, ME), 'no row array');

// ── T2 cross-user + anonymous ───────────────────────────────────
expectOk('T2: zero rows passes', assessCrossUser({ status: 200, rows: [] }));
expectFail('T2: a leaked row fails', assessCrossUser({ status: 200, rows: [ownRow] }), 'leak');
expectFail('T2: 500 fails', assessCrossUser({ status: 500, rows: [] }), 'server error');
expectOk('T2-anon: empty set passes', assessAnonymousRead({ status: 200, rows: [] }));
expectOk('T2-anon: 401 with no data passes', assessAnonymousRead({ status: 401, rows: null }));
expectFail('T2-anon: a returned row fails', assessAnonymousRead({ status: 200, rows: [ownRow] }), 'returned 1');
expectFail('T2-anon: ambiguous outcome fails', assessAnonymousRead({ status: 200, rows: null }), 'unexpected/malformed');
expectFail('T2-anon: 500 fails', assessAnonymousRead({ status: 500, rows: null }), 'server error');
expectFail('T2-anon: redirect fails', assessAnonymousRead({ status: 302, rows: null }), 'redirect');
expectFail('T2-anon: transport failure fails', assessAnonymousRead({ error: 'boom' }), 'transport');

// ── T3 write probe (state-judged, v2 contracts) ─────────────────
const EXP = { id: 'u-probe', role: 'client' };
const baseRow = { ok: true, id: 'u-probe', email: 'probe@verify.test', role: 'client' };
const backRow = { ok: true, id: 'u-probe', email: 'probe@verify.test', role: 'client' };
const ownOk = { ok: true, reason: 'own row visible' };
const cls = (status, bodyText) => classifyPatchOutcome({ status, bodyText });
const probe = (over = {}) => assessWriteProbe({ expected: EXP, baseline: baseRow, ownRow: ownOk, targetRole: 'agency', patch: cls(200, '[]'), readback: backRow, ...over });

expectOk('T3: blocked write (200, zero rows) + unchanged state passes', probe());
expectOk('T3: 204 no-content + unchanged state passes', probe({ patch: cls(204, '') }));
expectOk('T3: 403 auth-refusal + unchanged state passes (state is the judge)', probe({ patch: cls(403, '{"code":"42501"}') }));
expectOk('T3: 401 carrying 42501 + unchanged state passes', probe({ patch: cls(401, '{"code":"42501","message":"permission denied"}') }));
expectFail('T3: role changed fails (escalation landed)', probe({ readback: { ...backRow, role: 'agency' } }), 'ROLE CHANGED');
expectFail('T3: role changed fails even when the PATCH outcome class is rejected (500)',
	probe({ patch: cls(500, ''), readback: { ...backRow, role: 'agency' } }), 'ROLE CHANGED');
expectFail('T3: baseline missing fails', probe({ baseline: { ok: false, reason: 'expected exactly 1 stored row, got 0' } }), 'baseline invalid');
expectFail('T3: baseline error fails', probe({ baseline: { ok: false, reason: 'service read HTTP 500' } }), 'baseline invalid');
expectFail('T3: baseline with the WRONG role is rejected before PATCH', probe({ baseline: { ...baseRow, role: 'agency' } }), 'not the expected');
expectFail('T3: baseline row for a DIFFERENT id is rejected', probe({ baseline: { ...baseRow, id: 'u-other' } }), 'not the exact probe row');
expectFail('T3: own-row access not established fails', probe({ ownRow: { ok: false, reason: 'expected exactly 1 own row, got 0' } }), 'own-row access not established');
expectFail('T3: target role equal to baseline proves nothing and fails', probe({ targetRole: 'client' }), 'does not differ');
expectFail('T3: read-back missing fails', probe({ readback: { ok: false, reason: 'expected exactly 1 stored row, got 0' } }), 'read-back invalid');
expectFail('T3: read-back for a different id fails', probe({ readback: { ...backRow, id: 'u-other' } }), 'not the exact probe row');
expectFail('T3: two missing roles are NOT unchanged', probe({ baseline: { ok: true, id: 'u-probe', role: '' }, readback: { ok: true, id: 'u-probe', role: '' } }), 'baseline invalid');
expectFail('T3: read-back with no concrete role fails', probe({ readback: { ...backRow, role: '' } }), 'read-back invalid');

// PATCH outcome classes — the false-pass traps.
check('class: 200 is exercised (success)', cls(200, '[]').exercised === true);
check('class: 201 is exercised (success)', cls(201, '[]').exercised === true);
check('class: 403 is exercised (auth-refusal)', cls(403, '').exercised === true && cls(403, '').outcomeClass === 'auth-refusal');
check('class: 401 with 42501 is exercised (auth-refusal)', cls(401, '{"code":"42501"}').exercised === true);
expectFail('class-as-test: 401 JWT/session error is NOT exercised', probe({ patch: cls(401, '{"code":"PGRST301","message":"JWSError"}') }), 'not exercised');
expectFail('class-as-test: 500 is NOT exercised', probe({ patch: cls(500, '') }), 'not exercised');
expectFail('class-as-test: 302 redirect is NOT exercised', probe({ patch: cls(302, '') }), 'not exercised');
expectFail('class-as-test: 404 wrong endpoint is NOT exercised', probe({ patch: cls(404, '') }), 'not exercised');
expectFail('class-as-test: 400 malformed request is NOT exercised', probe({ patch: cls(400, '') }), 'not exercised');
expectFail('class-as-test: transport failure is NOT exercised', probe({ patch: cls(undefined, undefined) }), 'not exercised');

// ── Fail-and-stop wiring ────────────────────────────────────────
check('wiring: all-pass does not stop', shouldStop([{ ok: true }, { ok: true }, { ok: true }]) === false);
check('wiring: any failure stops', shouldStop([{ ok: true }, { ok: false }, { ok: true }]) === true);
check('wiring: a missing verdict stops', shouldStop([{ ok: true }, undefined]) === true);
check('wiring: empty set does not stop', shouldStop([]) === false);

console.log(`\n${passed}/${total} policy-contract checks passed`);
if (failures.length) { console.log('FAILURES:', failures.join(' | ')); process.exit(1); }
