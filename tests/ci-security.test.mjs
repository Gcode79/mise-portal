import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// CI secret scanning (2026-10-31): gitleaks gates the chain (a finding
// fails ci.yml, and both deploy lanes inherit the failure through
// workflow_call); npm audit rides the same job report-only. The pins
// here keep those properties from quietly eroding: a floating
// gitleaks version, a shallow checkout, or an audit that starts
// failing the build are all regressions against the ruling.

const ciYml = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const gitleaksToml = existsSync(new URL('../.gitleaks.toml', import.meta.url))
	? readFileSync(new URL('../.gitleaks.toml', import.meta.url), 'utf8')
	: '';

const security = ciYml.slice(ciYml.indexOf('\n  security:'));

describe('CI security job — secret scanning (2026-10-31)', () => {
	it('ci.yml carries a security job the lanes inherit via workflow_call', () => {
		assert.ok(security.length > 0, 'ci.yml must define a security job');
		assert.match(ciYml, /workflow_call:/);
	});

	it('checks out the FULL history for the scan', () => {
		assert.match(security, /fetch-depth: 0/);
	});

	it('pins gitleaks by exact version AND checksum — no floating tags', () => {
		assert.match(security, /GL_VERSION=8\.30\.1/);
		assert.match(security, /GL_SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb/);
		assert.match(security, /sha256sum -c/);
		assert.ok(!/gitleaks.*@latest/i.test(security), 'no @latest anywhere near the scanner');
		assert.ok(!/releases\/latest/i.test(security), 'the install must not resolve latest at run time');
	});

	it('scans git history with redaction, before dependencies are installed', () => {
		assert.match(security, /gitleaks git --redact/);
		assert.ok(security.indexOf('gitleaks git') < security.indexOf('npm ci'),
			'the scan runs on the clean checkout — node_modules never enters it');
	});

	it('scopes the scan to this change’s history (HEAD), never sibling branches (2026-10-31)', () => {
		// fetch-depth 0 clones every branch; an unscoped gitleaks walk
		// reads them all — planted-secret proof branches failed
		// unrelated scans until deleted. The gate judges the history
		// of the change in front of it.
		assert.match(security, /--log-opts="HEAD"/);
	});

	it('a repo-tracked pre-commit hook runs the same pinned scanner on staged content (2026-10-31)', () => {
		const hookPath = new URL('../.githooks/pre-commit', import.meta.url);
		assert.ok(existsSync(hookPath), '.githooks/pre-commit must exist');
		const hook = readFileSync(hookPath, 'utf8');
		assert.match(hook, /gitleaks protect --staged --redact/, 'the hook scans staged content with the repo config');
		assert.match(hook, /8\.30\.1/, 'the hook names the pinned version it pairs with');
		const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
		assert.match(readme, /git config core\.hooksPath \.githooks/, 'the setup note carries the one-time hooksPath step');
	});

	it('npm audit is report-only: captured under || true, counts surfaced, never a failure', () => {
		assert.match(security, /npm audit --json > \/tmp\/audit\.json \|\| true/);
		assert.match(security, /report-only/);
		// Since 2026-11-10 the counts are surfaced by ci/audit-summary.mjs,
		// not by inline shell variables: the workflow must invoke the
		// helper on the captured file, and the helper must exist and be
		// the thing that prints status and severity counts.
		assert.match(security, /node ci\/audit-summary\.mjs \/tmp\/audit\.json/);
		const helperUrl = new URL('../ci/audit-summary.mjs', import.meta.url);
		assert.ok(existsSync(helperUrl), 'ci/audit-summary.mjs must exist');
		const helper = readFileSync(helperUrl, 'utf8');
		assert.match(helper, /status=/);
		assert.match(helper, /critical=/);
		assert.match(helper, /high=/);
		// Behavioral check on the real helper (temporary fixtures only):
		// a valid result surfaces its exact counts with status=OK, and an
		// unusable result reports UNAVAILABLE with counts UNKNOWN rather
		// than fabricated zeros. Both exit zero - report-only throughout.
		const helperPath = fileURLToPath(helperUrl);
		const dir = mkdtempSync(join(tmpdir(), 'audit-summary-'));
		try {
			const validPath = join(dir, 'valid.json');
			writeFileSync(validPath, JSON.stringify({
				metadata: { vulnerabilities: { info: 0, low: 1, moderate: 2, high: 3, critical: 4, total: 10 } },
			}));
			const valid = spawnSync(process.execPath, [helperPath, validPath], { encoding: 'utf8' });
			assert.equal(valid.status, 0, 'a valid result exits zero (report-only)');
			assert.match(valid.stdout, /status=OK/);
			assert.match(valid.stdout, /critical=4/);
			assert.match(valid.stdout, /high=3/);
			const unusablePath = join(dir, 'unusable.json');
			writeFileSync(unusablePath, JSON.stringify({ error: { code: 'ENOAUDIT', summary: 'no audit' } }));
			const unusable = spawnSync(process.execPath, [helperPath, unusablePath], { encoding: 'utf8' });
			assert.equal(unusable.status, 0, 'an unusable result exits zero (report-only)');
			assert.match(unusable.stdout, /status=UNAVAILABLE/);
			assert.match(unusable.stdout, /counts UNKNOWN/);
			assert.ok(!/critical=0/.test(unusable.stdout), 'no fabricated zero counts');
			const invalidPath = join(dir, 'invalid.json');
			writeFileSync(invalidPath, JSON.stringify({
				metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: '3', total: 3 } },
			}));
			const invalid = spawnSync(process.execPath, [helperPath, invalidPath], { encoding: 'utf8' });
			assert.equal(invalid.status, 0, 'an invalid-count result exits zero (report-only)');
			assert.match(invalid.stdout, /status=UNAVAILABLE/);
			assert.match(invalid.stdout, /counts UNKNOWN/);
			assert.ok(!/critical=0/.test(invalid.stdout), 'no fabricated zero counts');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('the allowlist file extends the default ruleset and dates every exception', () => {
		assert.ok(gitleaksToml.length > 0, '.gitleaks.toml must exist at the repo root');
		assert.match(gitleaksToml, /\[extend\]\s*\nuseDefault = true/);
		const entries = gitleaksToml.match(/^\[\[allowlists\]\]$/gm) || [];
		const dated = gitleaksToml.match(/description = "\d{4}-\d{2}-\d{2}:/g) || [];
		assert.ok(entries.length >= 1, 'at least the anon-key case is recorded');
		assert.equal(dated.length, entries.length, 'every allowlist entry carries a dated reason');
		assert.ok(!/stopwords/i.test(gitleaksToml), 'no stopword blanket suppressions');
	});

	it('the anon-key allowlist binds the full payload span (ref + role + iat + exp), regex-only (QC narrowing, 2026-10-31)', () => {
		// The service-role key for the same project carries the SAME ref
		// fragment in its payload; the payloads diverge at the role claim,
		// after the ref. A ref-only regex would let a service-role key
		// ride this exception — the regex must span the payload through
		// the "role":"anon" claim (and beyond, to the iat/exp claims, so
		// the exception identifies this one issued public key).
		assert.match(gitleaksToml, /InpoZnB2a2lxdW16ZW1rbnBmaXRwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3NjQxNTcsImV4cCI6MjEwNTM0MDE1N30/,
			'the allowlist regex spans the full payload claim set');
		assert.ok(!/regexes = \['''InpoZnB2a2lxdW16ZW1rbnBmaXRw'''\]/.test(gitleaksToml),
			'the ref-only fragment must never return as the whole regex');
		// REGEX-ONLY, pinned (bisection on gitleaks 8.30.1, 2026-10-31):
		// an entry that also carried a paths condition suppressed
		// findings by path alone, defeating its own regex.
		const entry = gitleaksToml.slice(gitleaksToml.indexOf('[[allowlists]]'));
		assert.ok(!/^\s*paths\s*=/m.test(entry), 'no paths condition — it defeats the regex (proven 2026-10-31)');
	});
});

describe('CI supply chain — every action SHA-pinned (security.yml law, all lanes)', () => {
	it('no workflow uses a mutable tag ref; only 40-hex pins or local reusables', () => {
		const dir = new URL('../.github/workflows/', import.meta.url);
		for (const name of readdirSync(dir).filter((f) => f.endsWith('.yml'))) {
			const yml = readFileSync(new URL(name, dir), 'utf8');
			for (const m of yml.matchAll(/uses:\s*(\S+)/g)) {
				const ref = m[1];
				assert.ok(
					ref.startsWith('./') || /@[0-9a-f]{40}$/.test(ref),
					`${name}: '${ref}' is not SHA-pinned — mutable tags are a takeover vector`
				);
			}
		}
	});

	it('every workflow declares least-privilege GITHUB_TOKEN permissions (contents: read)', () => {
		const dir = new URL('../.github/workflows/', import.meta.url);
		for (const name of readdirSync(dir).filter((f) => f.endsWith('.yml'))) {
			const yml = readFileSync(new URL(name, dir), 'utf8');
			assert.match(yml, /^permissions:\s*\n\s*contents: read/m, `${name} must declare top-level permissions`);
			assert.ok(!/^permissions:\s*write-all/m.test(yml), `${name} must never use write-all`);
		}
	});

	it('Dependabot watches github-actions so the pins do not rot unreviewed', () => {
		const dep = readFileSync(new URL('../.github/dependabot.yml', import.meta.url), 'utf8');
		assert.match(dep, /package-ecosystem:\s*"github-actions"/);
		assert.match(dep, /package-ecosystem:\s*"npm"/);
	});

	it('deploy smoke guest project is overridable via vars.SMOKE_PROJECT_ID (default retained)', () => {
		const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
		assert.match(deploy, /vars\.SMOKE_PROJECT_ID/);
		assert.match(deploy, /project\/\$\{SMOKE_PROJECT_ID\}/);
	});

	it('the SQL harness lane exists but is manual-dispatch only until its replay spike passes', () => {
		const lane = readFileSync(new URL('../.github/workflows/sql-harness.yml', import.meta.url), 'utf8');
		assert.match(lane, /workflow_dispatch:/, 'maintainer-run on demand');
		assert.ok(!/pull_request:|push:/.test(lane), 'never a PR trigger while unproven (docs/sql-harness-ci.md)');
		for (const f of ['harness-007-invoice-payment', 'harness-019-trash-exclusion', 'harness-021-refund-dispute', 'harness-022-accept-invite', 'storage_vault_rls']) {
			assert.match(lane, new RegExp(f), `${f} runs in the lane`);
			assert.ok(existsSync(new URL(`../tests/${f}.sql`, import.meta.url)), `${f}.sql exists`);
		}
		assert.ok(existsSync(new URL('../docs/sql-harness-ci.md', import.meta.url)), 'promotion criteria documented');
	});
});
