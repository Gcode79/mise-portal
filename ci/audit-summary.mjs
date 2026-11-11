// npm audit summary for the CI workflow.
//
// REPORT-ONLY by design (2026-10-31): this script surfaces the
// dependency-audit status in the job output and can never fail
// the build; it always exits 0.
//
// Status is reported separately from counts. A result that is
// not a usable completed audit — an npm error object, malformed
// JSON, a missing/incomplete summary, or no result at all — is
// reported as UNAVAILABLE with a reason. It is NEVER reported as
// zero vulnerabilities: a failed or incomplete audit and a clean
// audit are different facts, and the summary must not merge them.
//
// A usable completed audit must also be internally consistent:
// every count is a nonnegative safe integer, and the reported
// total equals the sum of the severity counts. Fractional,
// negative, unsafe, or contradictory counts are not a completed
// audit result and are reported UNAVAILABLE.
//
// npm's supported result format (auditReportVersion 2) carries
// an "info" severity inside metadata.vulnerabilities. When
// "info" is present it is validated like every other count and
// joins the consistency sum. When it is absent, NO value is
// invented for it: the total is checked against the four
// reported severities only (the explicit absent-info branch
// below).
//
// A nonzero `npm audit` exit can accompany a valid completed
// audit (findings present); validity is judged from the result
// document, never from the exit code.
//
// Usage: node ci/audit-summary.mjs <path-to-audit.json>
import { readFileSync, existsSync } from 'node:fs';

const PREFIX = 'npm audit (report-only):';
function unavailable(reason) {
  console.log(`${PREFIX} status=UNAVAILABLE reason=${reason} - vulnerability counts UNKNOWN (not zero)`);
  process.exit(0);
}

const path = process.argv[2];
if (!path) unavailable('no-path-given');
if (!existsSync(path)) unavailable('no-result');

let raw;
try {
  raw = readFileSync(path, 'utf8');
} catch {
  unavailable('result-unreadable');
}
if (!raw || !raw.trim()) unavailable('no-result');

let a;
try {
  a = JSON.parse(raw);
} catch {
  unavailable('malformed-json');
}
if (!a || typeof a !== 'object' || Array.isArray(a)) unavailable('malformed-result');

// A completed audit against an endpoint that does not support
// it returns a valid JSON error object instead of a summary.
if (a.error) {
  const code = a.error && typeof a.error.code === 'string' ? a.error.code : 'unknown';
  unavailable(`audit-error-${code}`);
}

const v = a.metadata && a.metadata.vulnerabilities;
if (!v || typeof v !== 'object' || Array.isArray(v)) unavailable('incomplete-result');

function requireCount(field) {
  const n = v[field];
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) {
    unavailable(`invalid-count-${field}`);
  }
  return n;
}

const critical = requireCount('critical');
const high = requireCount('high');
const moderate = requireCount('moderate');
const low = requireCount('low');
const total = requireCount('total');

// Consistency, computed in BigInt so the check itself cannot
// lose precision on large (still safe-integer) counts.
let sum = BigInt(critical) + BigInt(high) + BigInt(moderate) + BigInt(low);
if ('info' in v) {
  sum += BigInt(requireCount('info'));
}
// Absent-info branch: no value is invented for "info"; the
// total stands or falls against the four reported severities.
if (BigInt(total) !== sum) unavailable('inconsistent-total');

console.log(`${PREFIX} status=OK critical=${critical} high=${high} moderate=${moderate} low=${low} total=${total}`);
