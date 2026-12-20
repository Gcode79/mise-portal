import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, cpSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('guard binds the script to one worktree, exact GitHub slug and optional SHA', (t) => {
	const tmp = mkdtempSync(join(tmpdir(), 'mise-context-'));
	t.after(() => rmSync(tmp, { recursive: true, force: true }));
	const env = { ...process.env };
	for (const name of Object.keys(env)) if (/^(GIT_|MISE_EXPECTED_SHA)/.test(name)) delete env[name];
	const git = (...args) => execFileSync('git', args, {cwd:tmp, env, stdio:'pipe'});
	git('init');
	git('-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '--allow-empty', '-m', 'fixture');
	git('remote', 'add', 'origin', 'git@github.com:Gcode79/mise-portal.git');
	mkdirSync(join(tmp, 'nested'));
	writeFileSync(join(tmp, 'package.json'), '{"name":"mise"}');
	for (const f of ['repo-context.json', 'verify-repo-context.mjs', 'safe-npm.mjs']) {
		cpSync(join('scripts', f), join(tmp, 'scripts', f));
	}
	const run = (cwd, name, args = [], extra = {}) => spawnSync(process.execPath,
		[join(tmp, 'scripts', name + '.mjs'), ...args], { cwd, encoding:'utf8', env:{ ...env, ...extra } });
	assert.equal(run(join(tmp, 'nested'), 'verify-repo-context').status, 0);
	assert.equal(run(process.cwd(), 'verify-repo-context').status, 1);
	assert.equal(run(tmp, 'verify-repo-context', [], { MISE_EXPECTED_SHA: 'mismatch' }).status, 1);
	for (const arg of ['--prefix=..', '--pref=..', '--ignore-scripts=true', '-g', '--workspace=other']) {
		const result = run(tmp, 'safe-npm', ['ci', arg]);
		assert.match(result.stderr, /unsupported command or option/);
	}
	assert.match(run(tmp, 'safe-npm', ['ci'], {npm_config_ignore_scripts:'true'}).stderr, /conflicting npm/);
	git('remote', 'set-url', 'origin', 'https://fixture-value@github.com/other/mise-portal.git');
	const refused = run(tmp, 'verify-repo-context');
	assert.equal(refused.status, 1);
	assert.doesNotMatch(refused.stdout + refused.stderr, /fixture-value/);
});
