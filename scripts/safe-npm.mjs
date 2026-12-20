#!/usr/bin/env node
// safe-npm.mjs — run npm commands only from a validated mise repo context.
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
// Why a wrapper and not package.json hooks: npm 12.0.2 in this environment
// does not fire root `preinstall`/`prebuild` hooks (verified 2026-12-19 —
// full-output runs show no hook execution; `prepare` does fire, but only
// after the install window the control must cover). See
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

const res = spawnSync('npm', args, { stdio: 'inherit', shell: process.platform === 'win32' });
process.exit(res.status ?? 1);
