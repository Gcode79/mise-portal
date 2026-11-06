// OSV-Scanner SARIF summary for the Security scans workflow.
//
// Reads the SARIF file produced by the official OSV reusable
// workflow, validates its structure, aggregates result counts
// across ALL runs in the document, and appends a summary to
// $GITHUB_STEP_SUMMARY.
//
// Failure policy (F2): a missing or malformed report is an
// OPERATIONAL failure — this script exits non-zero and the job
// goes visibly red. It never prints a green "unavailable"
// summary. A valid report with zero results is a success and
// reports 0.
//
// Usage: node ci/osv-summary.mjs <path-to-results.sarif>
import { readFileSync, appendFileSync, existsSync } from 'node:fs';

const path = process.argv[2];
function fail(message) {
  console.log(`::error::OSV summary: ${message}`);
  process.exit(1);
}

if (!path) fail('no SARIF path given');
if (!existsSync(path)) fail(`report missing: ${path} was not produced by the scan`);

let doc;
try {
  doc = JSON.parse(readFileSync(path, 'utf8'));
} catch (e) {
  fail(`report malformed: ${path} is not valid JSON (${e.message})`);
}
if (!doc || typeof doc !== 'object' || !Array.isArray(doc.runs)) {
  fail('report malformed: SARIF document has no runs array');
}

let total = 0;
const advisories = new Set();
for (const run of doc.runs) {
  if (!run || !Array.isArray(run.results)) {
    fail('report malformed: a run has no results array');
  }
  for (const r of run.results) {
    total += 1;
    if (r && typeof r.ruleId === 'string') advisories.add(r.ruleId);
  }
}

const md = [
  '## OSV-Scanner — report-only',
  '',
  `Vulnerability results (SARIF, aggregated across ${doc.runs.length} run(s)): **${total}** across **${advisories.size}** distinct advisories`,
  '',
  'Full results: the `OSV Scanner SARIF file` artifact on this run.',
  '',
].join('\n');
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
console.log(`OSV (report-only): sarif results=${total} advisories=${advisories.size} runs=${doc.runs.length}`);
