import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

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

	it('npm audit is report-only: exit status preserved for the strict classifier, never a failure', () => {
		// Updated 2026-11-04 (audit remediation): this pin previously
		// required the `|| true` capture — the exact mechanism the audit
		// found defective, because it discarded the exit status while
		// the inline summariser defaulted missing counts to zero. The
		// workflow now preserves the status and hands the raw JSON to
		// scripts/npm-audit-status.mjs, which classifies anything
		// incomplete or inconsistent as UNAVAILABLE — never CLEAN — and
		// still cannot fail the build (report-only policy unchanged).
		assert.match(security, /npm audit --json > \/tmp\/audit\.json \|\| audit_status=\$\?/);
		assert.match(security, /node scripts\/npm-audit-status\.mjs \/tmp\/audit\.json "\$audit_status"/);
		assert.match(security, /report-only/);
		const classifier = readFileSync(new URL('../scripts/npm-audit-status.mjs', import.meta.url), 'utf8');
		assert.match(classifier, /UNAVAILABLE/);
		assert.match(classifier, /critical/);
		assert.match(classifier, /high/);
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
