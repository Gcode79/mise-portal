// Regression contract for the project-page null-project 500
// (project500-20261203): the load returns project: null for the
// support-gate, suspended, and not-found states, and the page shell
// initializes state from data.project at component init — that read
// must stay null-safe or every null-project state 500s in SSR.
// Proven by executed replay 2026-12-03: admin (support-gate state)
// returned HTTP 500 "Cannot read properties of null (reading
// 'brand_color')" on the unfixed tree; agency/client returned 200.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');

describe('project page · null-project init safety', () => {
	it('the brand-color init read is optional-chained', () => {
		assert.match(page, /let p1BrandColor = \$state\(untrack\(\(\) => data\.project\?\.brand_color \|\| '#171717'\)\);/);
	});

	it('no init-time statement in the script block reads data.project unguarded', () => {
		const script = page.slice(page.indexOf('<script>'), page.indexOf('</script>'));
		// Init-time = a statement at script TOP LEVEL (brace depth 0 at
		// line start): $state/$derived initializers and bare const/let.
		// Handler bodies sit at depth >= 1 and only run in the full view;
		// an earlier line-shape heuristic matched their inner consts and
		// was corrected to depth tracking (2026-12-03).
		let depth = 0;
		const initLines = [];
		for (const line of script.split('\n')) {
			if (depth === 0 && (/\$state\(|\$derived\(|^\s*(const|let) \w+ = /.test(line))) initLines.push(line);
			for (const ch of line) { if (ch === '{') depth++; else if (ch === '}') depth--; }
		}
		const offenders = initLines.filter((l) => /data\.project\./.test(l));
		assert.deepEqual(offenders, [], `unguarded init-time data.project reads: ${offenders.join(' | ')}`);
	});
});
