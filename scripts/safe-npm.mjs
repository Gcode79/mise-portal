#!/usr/bin/env node
// safe-npm.mjs — run npm commands only from a validated repo context.
//
// Usage: node scripts/safe-npm.mjs <npm args...>
//   e.g.  node scripts/safe-npm.mjs ci
//         node scripts/safe-npm.mjs install --no-audit --no-fund
//         node scripts/safe-npm.mjs run build
//
// Prevents the 2026-12-19 incident class: an npm command executing against
// the wrong directory (a mistargeted `npm ci` partially deleted the main
// tree's node_modules). Validation runs BEFORE npm starts, so a refusal
// blocks the operation itself, not just its output.
//
// --ignore-scripts is REFUSED: it is the verified bypass for the
// preinstall/prebuild identity guards (npm 12.0.2, tested 2026-12-19), and
// this repo's dependencies (esbuild, workerd) need their install scripts —
// a scripts-skipped tree is not a working tree. See the bypass matrix in
// docs/engineering-controls.md.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const guard = spawnSync(process.execPath, [join(here, 'verify-repo-context.mjs')], { stdio: 'inherit' });
if (guard.status !== 0) process.exit(guard.status ?? 1);

const args = process.argv.slice(2);
if (args.length === 0) {
	console.error('[safe-npm] usage: node scripts/safe-npm.mjs <npm args...> (e.g. ci | install | run build)');
	process.exit(2);
}
// Permit documented operations only. npm accepts abbreviated, assigned
// and environment options, so a spelling blacklist cannot bind its target.
const [command, ...options] = args;
const supported = ['ci', 'install', 'run', 'test', '--version'].includes(command);
const validOption = (arg) => /^--(?:no-audit|no-fund|offline|prefer-offline|dry-run|foreground-scripts|silent)$/.test(arg);
const validArgument = (arg) => /^[a-z0-9@][\w@./:-]*$/i.test(arg) || validOption(arg);
if (!supported || !options.every(validArgument) ||
	(command === 'ci' && !options.every(validOption)) ||
	(command === '--version' && options.length)) {
	console.error('[safe-npm] unsupported command or option. Prefix, workspace, global and script overrides are refused.');
	process.exit(1);
}
for (const [name, value] of Object.entries(process.env)) {
	if (/^npm_config_prefix$/i.test(name)) { delete process.env[name]; continue; }
	if (/^npm_config_(global|location|workspace[s]?|ignore[_-]scripts)$/i.test(name) &&
		value && !/^(false|0)$/i.test(value)) {
		console.error('[safe-npm] conflicting npm environment option');
		process.exit(1);
	}
}

// Anchor npm at the verified root even from subdirectories. Check effective
// script policy first so a user or project .npmrc cannot disable hooks.
const opts = { cwd: dirname(here), shell: process.platform === 'win32' };
const policy = spawnSync('npm', ['config', 'get', 'ignore-scripts'], { ...opts, encoding: 'utf8' });
if (policy.status !== 0 || policy.stdout.trim() !== 'false') {
	console.error('[safe-npm] npm scripts disabled or policy unavailable');
	process.exit(1);
}
const res = spawnSync('npm', ['--no-global', '--workspaces=false', ...args], { ...opts, stdio: 'inherit' });
process.exit(res.status ?? 1);
