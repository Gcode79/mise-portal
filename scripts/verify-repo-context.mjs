#!/usr/bin/env node
// verify-repo-context.mjs — refuses dependency installs and builds from a
// directory that is not this repository's worktree root.
//
// Expected identity is read from scripts/repo-context.json next to this
// script: { "packageName": "...", "githubRepository": "..." }. Missing or
// unreadable config fails closed. See docs/engineering-controls.md
// (cross-venture adoption) for porting the kit to another repository.
//
// Scope, stated honestly: this guard verifies project IDENTITY and logs the
// resolved root. It cannot detect "right project, wrong intent" — always
// pass an explicit working directory and confirm the logged cwd.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const fail = (message) => {
	console.error(`[repo-context] FAIL: ${message}`);
	console.error(`[repo-context] cwd: ${process.cwd()}`);
	console.error('[repo-context] Refusing to continue. Pass an explicit working directory (the repo or worktree root) to the npm/build command.');
	process.exit(1);
};

// Expected identity: required config, fail closed (no silent defaults).
const configPath = join(here, 'repo-context.json');
if (!existsSync(configPath)) {
	fail(`${configPath} is missing — create it with {"packageName": "...", "githubRepository": "..."} (see docs/engineering-controls.md, cross-venture adoption)`);
}
let config;
try {
	config = JSON.parse(readFileSync(configPath, 'utf8'));
} catch {
	fail(`${configPath} is unreadable`);
}
if (typeof config?.packageName !== 'string' || !config.packageName.trim() ||
	typeof config.githubRepository !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(config.githubRepository)) {
	fail('config must declare packageName and githubRepository (owner/name)');
}

const root = realpathSync(join(here, '..'));
const git = (...args) => execFileSync('git', args, {
	cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
}).trim();

let remote, head;
try {
	if (realpathSync(git('rev-parse', '--show-toplevel')) !== root) fail('different Git worktree');
	remote = git('remote', 'get-url', 'origin');
	head = git('rev-parse', '--verify', 'HEAD');
} catch {
	fail('Git worktree, commit or origin unavailable');
}
// Credentials can occur in HTTPS URLs. Never print the raw value.
const match = /^(?:https:\/\/(?:[^/?#@]+@)?github\.com(?::443)?\/|git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(remote);
if (match?.[1].toLowerCase() !== config.githubRepository.toLowerCase()) fail('unexpected Git origin');
if (process.env.MISE_EXPECTED_SHA && process.env.MISE_EXPECTED_SHA !== head) fail('candidate SHA mismatch');

// Walk up like npm does: find the nearest package.json ancestor.
let dir = process.cwd();
let pkgPath = null;
for (let i = 0; i < 12 && pkgPath === null; i += 1) {
	const candidate = resolve(dir, 'package.json');
	if (existsSync(candidate)) {
		pkgPath = candidate;
		break;
	}
	const parent = dirname(dir);
	if (parent === dir) break;
	dir = parent;
}
if (pkgPath === null) fail('no package.json found in cwd or any ancestor directory');

if (realpathSync(dirname(pkgPath)) !== root) fail('nested or different package root');
if (realpathSync(pkgPath) !== join(root, 'package.json')) fail('external package manifest');

let pkg;
try {
	pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
} catch {
	fail(`package.json at ${pkgPath} is unreadable`);
}
if (pkg.name !== config.packageName) {
	fail(`package.json at ${pkgPath} is "${pkg.name ?? '<unnamed>'}", expected "${config.packageName}" — wrong project directory`);
}

console.log(`[repo-context] OK: ${config.packageName} root=${root} cwd=${process.cwd()} HEAD=${head}`);
