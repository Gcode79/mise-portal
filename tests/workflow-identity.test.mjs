// Workflow identity pins (audit fix 2026-11-04).
//
// Mechanism pins in the house style: these prove the release chains are
// WIRED to one immutable identity — the property findings 1 and 3 of
// the 2026-11-04 audit showed missing. deploy.yml must resolve the
// requested ref to a single SHA before the chain starts and pass that
// SHA to test, migrate, and deploy; ci.yml must accept and honor the
// ref input; staging.yml must pin every checkout to the PR head SHA it
// names in its receipt.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateNpmAuditOutput, formatNpmAuditStatus } from '../scripts/npm-audit-status.mjs';

const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8');
const staging = readFileSync('.github/workflows/staging.yml', 'utf8');

/** Every actions/checkout step in a workflow must carry an explicit ref. */
function assertNoBareCheckout(yml, name, allowedRefs) {
	const lines = yml.split('\n');
	lines.forEach((line, i) => {
		if (!line.includes('actions/checkout@v4')) return;
		const window = lines.slice(i, i + 4).join('\n');
		const m = window.match(/ref:\s*(.+)/);
		assert.ok(m, `${name}: checkout at line ${i + 1} has no explicit ref`);
		assert.ok(
			allowedRefs.some((r) => m[1].includes(r)),
			`${name}: checkout at line ${i + 1} pins unexpected ref '${m[1].trim()}'`
		);
	});
}

describe('workflow identity — one immutable SHA per chain', () => {
	it('ci.yml declares a workflow_call ref input and honors it at checkout', () => {
		assert.match(ci, /workflow_call:\s*\n\s+inputs:\s*\n\s+ref:/);
		assert.match(ci, /ref:\s*\$\{\{\s*inputs\.ref\s*\}\}/);
	});

	it('deploy.yml resolves the requested ref to one SHA before the chain', () => {
		assert.match(deploy, /resolve-ref:/);
		assert.match(deploy, /commits\/\$\{REQUESTED\}/);
		// The resolved identity must validate as a full hexadecimal
		// commit SHA — a length-only check would accept any 40 chars.
		assert.match(deploy, /\^\[0-9a-f\]\{40\}\$/, 'resolved SHA validates as 40 lowercase hex characters');
		// The receipt: the resolved SHA lands in the job summary.
		assert.match(deploy, /Release identity:.*GITHUB_STEP_SUMMARY/);
	});

	it('deploy.yml preflights target compatibility inside resolve-ref, before any mutation', () => {
		// The gate lives in resolve-ref — the job test, migrate, and
		// deploy all need — and inspects the TARGET's tree through the
		// API (the target itself is never checked out before the gate).
		const resolveJob = deploy.slice(deploy.indexOf('resolve-ref:'), deploy.indexOf('\n  test:'));
		assert.match(resolveJob, /git\/trees\/\$\{RESOLVED\}/, 'the resolved target tree is listed via the API');
		assert.match(resolveJob, /scripts\/release-preflight\.sh/, 'the preflight script runs inside resolve-ref');
		const preflight = readFileSync('scripts/release-preflight.sh', 'utf8');
		assert.match(preflight, /scripts\/smoke\.sh/, 'the smoke helper is a required target capability');
		assert.match(preflight, /scripts\/npm-audit-status\.mjs/, 'the audit classifier is a required target capability');
	});

	it('deploy.yml passes the resolved SHA to test, migrate, and deploy', () => {
		assert.match(deploy, /uses: \.\/\.github\/workflows\/ci\.yml\s*\n\s+with:\s*\n\s+ref:\s*\$\{\{\s*needs\.resolve-ref\.outputs\.sha\s*\}\}/);
		const checkouts = deploy.match(/ref:\s*\$\{\{\s*needs\.resolve-ref\.outputs\.sha\s*\}\}/g) || [];
		assert.ok(checkouts.length >= 2, 'migrate and deploy checkouts both pin the resolved SHA');
		// Nothing downstream re-resolves the raw request.
		assert.ok(!/ref:\s*\$\{\{\s*inputs\.ref/.test(deploy), 'no checkout consumes inputs.ref directly');
	});

	it('deploy.yml checkouts are all pinned (migrate-status pins main explicitly)', () => {
		// Allowed refs: the resolved SHA (the chain's target checkouts),
		// main (migrate-status's explicit pin), and github.sha — which
		// in resolve-ref names the workflow's OWN commit for the
		// preflight tooling checkout, in both push and dispatch events.
		assertNoBareCheckout(deploy, 'deploy.yml', ['needs.resolve-ref.outputs.sha', 'main', 'github.sha']);
	});

	it('staging.yml pins every checkout to the PR head SHA it names', () => {
		assertNoBareCheckout(staging, 'staging.yml', ['github.event.pull_request.head.sha']);
		assert.match(staging, /uses: \.\/\.github\/workflows\/ci\.yml\s*\n\s+with:\s*\n\s+ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);
		// Only migrate-staging and deploy-staging carry an explicit
		// rev-parse assertion; the receipt must say exactly that, not
		// imply the reusable CI jobs assert their own HEAD.
		const asserts = staging.match(/git rev-parse HEAD/g) || [];
		assert.ok(asserts.length >= 2, 'migrate-staging and deploy-staging assert their HEAD');
		assert.match(staging, /staging migration and deployment jobs checked it out and asserted their HEAD/);
		assert.ok(!staging.includes('(each job asserts its HEAD)'), 'receipt does not overstate which jobs assert HEAD');
	});

	it('ci.yml preserves the npm audit exit status for the classifier', () => {
		assert.match(ci, /npm audit --json > \/tmp\/audit\.json \|\| audit_status=\$\?/);
		assert.match(ci, /node scripts\/npm-audit-status\.mjs \/tmp\/audit\.json "\$audit_status"/);
		assert.ok(!ci.includes('npm audit --json > /tmp/audit.json || true'), 'audit status is not discarded with || true');
	});
});

const auditOutput = (vulnerabilities) => JSON.stringify({ metadata: { vulnerabilities } });
const cleanCounts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
const findingCounts = { info: 1, low: 2, moderate: 3, high: 4, critical: 1, total: 11 };

describe('npm audit classifier — incomplete is never CLEAN', () => {
	it('classifies a valid zero-finding audit as CLEAN', () => {
		const result = evaluateNpmAuditOutput(auditOutput(cleanCounts), 0);
		assert.equal(result.status, 'CLEAN');
		assert.match(formatNpmAuditStatus(result), /AUDIT STATUS: CLEAN/);
	});

	it('classifies a valid nonzero audit as FINDINGS, including when npm exits nonzero', () => {
		const result = evaluateNpmAuditOutput(auditOutput(findingCounts), 1);
		assert.equal(result.status, 'FINDINGS');
		assert.equal(result.counts.total, 11);
	});

	it('classifies empty and malformed output as UNAVAILABLE', () => {
		assert.equal(evaluateNpmAuditOutput('', 1).status, 'UNAVAILABLE');
		assert.equal(evaluateNpmAuditOutput('{"metadata":', 0).status, 'UNAVAILABLE');
		assert.equal(evaluateNpmAuditOutput('{}', 0).status, 'UNAVAILABLE');
	});

	it('classifies incomplete metadata as UNAVAILABLE instead of defaulting counts to zero', () => {
		const { total, ...withoutTotal } = cleanCounts;
		assert.equal(evaluateNpmAuditOutput(auditOutput(withoutTotal), 0).status, 'UNAVAILABLE');
		const { critical, ...withoutCritical } = cleanCounts;
		assert.equal(evaluateNpmAuditOutput(auditOutput(withoutCritical), 0).status, 'UNAVAILABLE');
	});

	it('classifies internally inconsistent counts as UNAVAILABLE', () => {
		assert.equal(
			evaluateNpmAuditOutput(auditOutput({ ...findingCounts, total: 10 }), 1).status,
			'UNAVAILABLE'
		);
		assert.equal(
			evaluateNpmAuditOutput(auditOutput({ ...cleanCounts, low: -1, total: -1 }), 0).status,
			'UNAVAILABLE'
		);
	});

	it('classifies audit-command failure as UNAVAILABLE', () => {
		assert.equal(evaluateNpmAuditOutput(auditOutput(cleanCounts), 1).status, 'UNAVAILABLE');
		assert.equal(evaluateNpmAuditOutput('{"error":{"code":"EAUDITNOPJSON"}}', 1).status, 'UNAVAILABLE');
		assert.equal(evaluateNpmAuditOutput(auditOutput(cleanCounts), Number.NaN).status, 'UNAVAILABLE');
	});
});
