#!/usr/bin/env node
// verify-repo-context.mjs — refuses dependency installs and builds from a
// directory that is not this repository's worktree root.
//
// Expected identity is read from scripts/repo-context.json next to this
// script: { "packageName": "...", "remoteContains": "..." }. Missing or
// unreadable config fails closed. See docs/engineering-controls.md
// (cross-venture adoption) for porting the kit to another repository.
//
// Scope, stated honestly: this guard verifies project IDENTITY and logs the
// resolved root. It cannot detect "right project, wrong intent" — always
// pass an explicit working directory and confirm the logged cwd.
import { existsSync, readFileSync } from 'node:fs';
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
	fail(`${configPath} is missing — create it with {"packageName": "...", "remoteContains": "..."} (see docs/engineering-controls.md, cross-venture adoption)`);
}
let config;
try {
	config = JSON.parse(readFileSync(configPath, 'utf8'));
} catch {
	fail(`${configPath} is unreadable`);
}
if (!config.packageName || !config.remoteContains) {
	fail(`${configPath} must declare packageName and remoteContains`);
}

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

let pkg;
try {
	pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
} catch {
	fail(`package.json at ${pkgPath} is unreadable`);
}
if (pkg.name !== config.packageName) {
	fail(`package.json at ${pkgPath} is "${pkg.name ?? '<unnamed>'}", expected "${config.packageName}" — wrong project directory`);
}

// Repo identity: the worktree root's git origin must match.
const root = dirname(pkgPath);
let remote = '';
try {
	remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
		cwd: root,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'ignore'],
	}).trim();
} catch {
	// git unavailable or origin unset — handled by the check below.
}
if (!remote.includes(config.remoteContains)) {
	fail(`git origin at ${root} is "${remote || '<none>'}", expected a URL containing "${config.remoteContains}"`);
}

console.log(`[repo-context] OK: ${pkg.name} root=${root} cwd=${process.cwd()} origin=${remote}`);
