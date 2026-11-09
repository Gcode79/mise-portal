// Release-preflight regression fixtures (audit remediation, review
// round 2, 2026-11-04).
//
// Runs scripts/release-preflight.sh — the exact script deploy.yml's
// resolve-ref job executes — against fixture path lists. The
// pre-helper fixture represents a target commit from before the audit
// remediation: it carries neither scripts/smoke.sh nor
// scripts/npm-audit-status.mjs. Because deploy.yml's test, migrate,
// and deploy jobs all `needs` the resolve-ref job, a preflight
// rejection leaves migration and deployment unreachable — the
// incompatibility is discovered before any mutation, never after.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'mise-preflight-'));

function runPreflight(paths) {
	const list = join(dir, `tree-${Math.random().toString(36).slice(2)}.txt`);
	writeFileSync(list, paths.join('\n') + '\n');
	return new Promise((resolve) => {
		execFile('bash', ['scripts/release-preflight.sh', list], { timeout: 30000 }, (err, stdout, stderr) => {
			resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr });
		});
	});
}

const SUPPORTED_TREE = [
	'package.json',
	'scripts/migrate.mjs',
	'scripts/npm-audit-status.mjs',
	'scripts/smoke.sh',
	'src/hooks.server.js'
];

// A pre-remediation target: real paths such a tree carries, with both
// verification helpers absent.
const PRE_HELPER_TREE = [
	'package.json',
	'scripts/migrate.mjs',
	'scripts/seed-staging.mjs',
	'src/hooks.server.js',
	'src/lib/supportAccess.js'
];

describe('release-preflight.sh — target compatibility gate', () => {
	it('a target carrying both verification helpers passes', async () => {
		const r = await runPreflight(SUPPORTED_TREE);
		assert.equal(r.code, 0, r.stderr || r.stdout);
		assert.match(r.stdout, /preflight OK/);
	});

	it('a pre-helper target is rejected, naming both missing helpers', async () => {
		const r = await runPreflight(PRE_HELPER_TREE);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /PREFLIGHT FAIL/);
		assert.match(r.stderr, /scripts\/smoke\.sh/);
		assert.match(r.stderr, /scripts\/npm-audit-status\.mjs/);
		assert.match(r.stderr, /No migration or deployment has run/);
	});

	it('a target missing only the smoke script is rejected for exactly that', async () => {
		const r = await runPreflight(SUPPORTED_TREE.filter((p) => p !== 'scripts/smoke.sh'));
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /scripts\/smoke\.sh/);
		assert.doesNotMatch(r.stderr, /npm-audit-status/);
	});

	it('a target missing only the audit classifier is rejected for exactly that', async () => {
		const r = await runPreflight(SUPPORTED_TREE.filter((p) => p !== 'scripts/npm-audit-status.mjs'));
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /scripts\/npm-audit-status\.mjs/);
	});

	it('lookalike paths do NOT satisfy the check — the comparison is literal', async () => {
		// scripts/smokeXsh and scripts/npm-audit-statusXmjs would match
		// the required names under a regex grep (dots as wildcards).
		// The preflight compares literally (-F), so this tree — which
		// lacks both exact helpers — must be rejected, naming them.
		const lookalikes = [
			'package.json',
			'scripts/migrate.mjs',
			'scripts/smokeXsh',
			'scripts/npm-audit-statusXmjs',
			'src/hooks.server.js'
		];
		const r = await runPreflight(lookalikes);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /PREFLIGHT FAIL/);
		assert.match(r.stderr, /scripts\/smoke\.sh/);
		assert.match(r.stderr, /scripts\/npm-audit-status\.mjs/);
	});
});
