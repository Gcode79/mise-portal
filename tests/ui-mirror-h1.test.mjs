// tests/ui-mirror-h1.test.mjs
// H1 (locked order, Joshua's sequencing 2026-10-13): viewport height —
// mirrored surfaces compose as an app shell: the PAGE never scrolls at
// desktop widths; the content column scrolls internally and the rail's
// list owns its overflow. The dashboard half shipped inside D1
// (.main-content.mirror-fluid); H1 completes the project page + the
// shared body lock in the rail's effect (the lines R1 deliberately
// excluded as this batch's scope — the R1 pin was amended accordingly).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const rail = await readFile(new URL('../src/lib/components/ActivityRail.svelte', import.meta.url), 'utf8');
const project = await readFile(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const dashboard = await readFile(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');

describe('H1 — the shell lock (rail effect)', () => {
	it('locks body overflow at the desktop breakpoint and restores it on cleanup', () => {
		assert.match(rail, /document\.body\.style\.overflow = mq\.matches \? 'hidden' : '';/);
		assert.match(rail, /return \(\) => \{\s*mq\.removeEventListener\('change', apply\);\s*document\.body\.style\.paddingRight = '';\s*document\.body\.style\.overflow = '';/);
	});
	it('uses the same breakpoint as the body offset (min-width: 1101px)', () => {
		assert.match(rail, /window\.matchMedia\('\(min-width: 1101px\)'\)/);
	});
});

describe('H1 — project page column', () => {
	it('the mirrored column is viewport-height with internal scroll, desktop only', () => {
		assert.match(project, /@media \(min-width: 1101px\) \{\s*\.portal-inner\.mirror-fluid \{ height: 100dvh; overflow-y: auto; box-sizing: border-box; \}\s*\}/);
	});
	it('below the breakpoint nothing is locked: the base column rule carries no height', () => {
		const base = project.match(/\.portal-inner \{([^}]*)\}/)?.[1] ?? '';
		assert.ok(base.length > 0, 'base .portal-inner rule present');
		assert.doesNotMatch(base, /height|overflow/);
	});
	it('the lock applies only under the mirror (flag-off keeps natural page scroll)', () => {
		assert.match(project, /class="portal-inner" class:mirror-fluid=\{mirror\}/);
	});
});

describe('H1 — dashboard half (already shipped in D1, pinned so it cannot silently regress)', () => {
	it('the dashboard center is viewport-height with internal scroll at the same breakpoint', () => {
		assert.match(dashboard, /@media \(min-width: 1101px\) \{\s*\.main-content\.mirror-fluid \{ height: 100dvh; overflow-y: auto; box-sizing: border-box; \}\s*\}/);
	});
});
