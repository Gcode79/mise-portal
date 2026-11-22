// project-page-null-guard.test.mjs — PROPOSED candidate regression
// test, Tier A (source-level, runs anywhere node runs).
//
// The project page's load deliberately returns project: null for
// the not-found, access-denied, and support-gate states. Any
// script-level initializer in +page.svelte that dereferences
// data.project unguarded turns those designed states into a 500.
// This test walks the component's <script> block tracking function
// depth: dereferences inside function bodies are event-path only
// (reachable from the full-project UI) and are allowed; a
// dereference at function depth 0 is init-path and must be
// optional-chained (data.project?.) or absent.
//
// Tier B (render-level, specified in the proposal, NOT this file):
// SSR-render the page against the five load shapes and assert the
// intended state renders with no project content exposed.
// Run via the repo suite (npm test) or standalone:
//   node --test tests/project-page-null-guard.test.mjs [path-to-page.svelte]
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const path = process.argv[2] ?? 'src/routes/project/[id]/+page.svelte';
const src = readFileSync(path, 'utf8');
const script = src.slice(src.indexOf('<script'), src.indexOf('</script>'));
const lines = script.splitlines ? script.split('\n') : script.split('\n');

let depth = 0; // function depth
let brace = 0; // brace depth at which the current function started
const fnBraces = [];
const violations = [];
lines.forEach((line, i) => {
	const opensFn = /\bfunction\b|=>\s*\{/.test(line);
	// check derefs BEFORE adjusting depth for this line's own opener:
	// an initializer on the same line as a function opener belongs to
	// the enclosing scope only if it precedes the opener — the one
	// case in this file (untrack(() => …)) is an argument, i.e. init.
	for (const m of line.matchAll(/data\.project\./g)) {
		const guarded = line.slice(m.index).startsWith('data.project?.');
		if (!guarded && fnBraces.length === 0) {
			violations.push(`${i + 1}: ${line.trim().slice(0, 120)}`);
		}
	}
	for (const ch of line) {
		if (ch === '{') { brace++; if (opensFn && brace === (fnBraces.at(-1) ?? 0) + 1) fnBraces.push(brace); }
		if (ch === '}') { if (fnBraces.at(-1) === brace) fnBraces.pop(); brace--; }
	}
});

test('no unguarded init-path data.project dereference in the page script', () => {
	assert.deepEqual(violations, [], `unguarded init-path dereference(s):\n${violations.join('\n')}`);
});
