// Mobile polish (audit #2: IF-4, IF-5). Verified by a rendering
// harness built from the pages' real style blocks + the self-hosted
// Inter font: at 390px and 360px both tab rows measure
// scrollWidth == clientWidth with the last tab fully inside, and
// the Activity rail's box lands below the main content on both
// pages. These pins hold the source shape that produced those
// measurements; QC re-measures on production.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rail = readFileSync(new URL('../src/lib/components/ActivityRail.svelte', import.meta.url), 'utf8');
const dash = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
const proj = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');

describe('IF-4 — the rail renders after the primary content on mobile', () => {
	it('the rail takes order 99 at the shell breakpoint', () => {
		assert.match(rail, /@media \(max-width: 1100px\) \{\s*\.activity-rail \{[^}]*order: 99;/);
	});
	it('both shells become flex columns at the same breakpoint', () => {
		assert.match(dash, /@media \(max-width: 1100px\) \{\s*\.app-layout \{ display: flex; flex-direction: column; \}/);
		assert.match(proj, /@media \(max-width: 1100px\) \{\s*\.portal-inner \{ display: flex; flex-direction: column; \}/);
	});
	it('the desktop rail stays the fixed 320px rail (geometry untouched)', () => {
		assert.match(rail, /\.activity-rail \{\s*position: fixed;\s*right: 0;\s*top: 0;\s*bottom: 0;\s*width: 320px;/);
	});
});

describe('IF-5 — five tabs fit at phone widths', () => {
	it('dashboard tabs tighten only inside the mobile query', () => {
		assert.match(dash, /@media \(max-width: 640px\) \{\s*\.da-tabs \{ gap: 0\.75rem; \}\s*.da-tab \{ font-size: var\(--text-sm\); \}/);
		assert.match(dash, /\.da-tabs \{ display: flex; gap: 1\.375rem;/); // desktop row unchanged
	});
	it('project mirror tabs tighten and drop the scroll fade', () => {
		assert.match(proj, /\.portal-inner\.mirror-fluid \.portal-tabs \{ gap: 0\.125rem; -webkit-mask-image: none; mask-image: none; \}/);
		assert.match(proj, /\.portal-inner\.mirror-fluid \.portal-tab \{ padding: 0\.5rem 0\.35rem; font-size: var\(--text-xs\); \}/);
		assert.match(proj, /\.portal-tab \{\s*background: none;\s*border: none;\s*padding: 0\.625rem 1rem;/); // desktop tab unchanged
	});
});
