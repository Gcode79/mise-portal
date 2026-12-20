#!/usr/bin/env node
// verify-repo-context.mjs — refuses dependency installs and builds from a
// directory that is not this repository's worktree root.
//
// Prevents recurrence of the 2026-12-19 dependency incident, where a
// mistargeted `npm ci` (omitted working directory) ran against the main
// tree's node_modules and partially deleted it while orphaned dev servers
// held locks on native bindings. See docs/engineering-controls.md.
//
// Scope, stated honestly: this guard verifies project IDENTITY and logs the
// resolved root. It cannot detect "right project, wrong intent" — always
// pass an explicit working directory to npm/build commands and confirm the
// logged cwd. Wired as the `preinstall` and `prebuild` hooks in package.json.
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';

const fail = (message) => {
	console.error(`[repo-context] FAIL: ${message}`);
	console.error(`[repo-context] cwd: ${process.cwd()}`);
	console.error('[repo-context] Refusing to continue. Pass an explicit working directory (the repo or worktree root) to the npm/build command.');
	process.exit(1);
};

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
if (pkg.name !== 'mise') {
	fail(`package.json at ${pkgPath} is "${pkg.name ?? '<unnamed>'}", expected "mise" — wrong project directory`);
}

// Repo identity: the worktree root's git origin must be Gcode79/mise-portal.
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
if (!remote.includes('mise-portal')) {
	fail(`git origin at ${root} is "${remote || '<none>'}", expected a Gcode79/mise-portal URL`);
}

console.log(`[repo-context] OK: ${pkg.name} root=${root} cwd=${process.cwd()} origin=${remote}`);
