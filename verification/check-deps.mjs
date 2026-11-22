// check-deps.mjs — static dependency-closure preflight.
//
//   node check-deps.mjs <entry-file> [more-entry-files...]
//
// Walks the relative-import graph (import ... from './x', import
// './x', export ... from './x', import('./x')) transitively from the
// entry files and asserts that every relative specifier resolves to
// a real file on disk. Purely static: nothing is executed, no module
// is loaded. Exit 0 = the closure is complete; exit 1 = at least one
// required sibling is missing, named in the output.
//
// This exists because run 44895176327 died in the migration phase:
// the harness copied scripts/migrate.mjs into a temporary directory
// without its sibling migrateLogic.mjs, and Node failed with
// ERR_MODULE_NOT_FOUND only after the stack had been started. This
// preflight runs on the assembled workdir BEFORE the stack starts,
// so that class of omission fails in seconds, with the missing file
// named.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SPECIFIER = /(?:import|export)[^'"]*?from\s*['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)|import\s*['"](\.[^'"]+)['"]/g;

const missing = [];
const visited = new Set();
function walk(file) {
	const abs = resolve(file);
	if (visited.has(abs)) return;
	visited.add(abs);
	if (!existsSync(abs)) {
		missing.push({ from: '(entry)', specifier: file });
		return;
	}
	const source = readFileSync(abs, 'utf8');
	for (const match of source.matchAll(SPECIFIER)) {
		const spec = match[1] || match[2] || match[3];
		if (!spec) continue;
		const target = resolve(dirname(abs), spec);
		if (!existsSync(target) || !statSync(target).isFile()) {
			missing.push({ from: abs, specifier: spec });
		} else {
			walk(target);
		}
	}
}

for (const entry of process.argv.slice(2)) walk(entry);

if (missing.length > 0) {
	for (const m of missing) console.log(`MISSING ${m.specifier} (imported from ${m.from})`);
	console.log(`check-deps: FAIL — ${missing.length} unresolved relative import(s) across ${visited.size} file(s)`);
	process.exit(1);
}
console.log(`check-deps: PASS — relative-import closure complete across ${visited.size} file(s)`);
