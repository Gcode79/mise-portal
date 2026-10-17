// Design audit #3 — project page items: IF-2 (released files carry an
// explicit Download action, not just a bare filename link) and VH-2
// (the mobile project title holds the 24px title system instead of
// stepping down to 20px while dashboard/settings hold 24px).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');

describe('audit #3 · project page', () => {
	it('VH-2: the base title is the 24px token and no mobile rule steps it down', () => {
		assert.match(page, /\.project-title \{\s*font-size: var\(--text-2xl\);/);
		const mobile = page.slice(page.indexOf('@media (max-width: 640px)'));
		assert.ok(!/\.project-title \{[^}]*font-size/.test(mobile), 'mobile block must not restyle the title size');
	});

	it('IF-2: a released file row carries an explicit Download action to the byte route', () => {
		const dl = page.match(/<a class="btn-ghost btn-sm" href="\/vault\/\{data\.project\.id\}\/f\/\{f\.id\}" download>Download<\/a>/g) ?? [];
		assert.equal(dl.length, 1);
		// It is gated on the released state, beside the status pill — the
		// locked branch (filename button/span + preview) gains nothing.
		const releasedIdx = page.indexOf('<a class="btn-ghost btn-sm" href="/vault/{data.project.id}/f/{f.id}" download>');
		// AMENDED 2026-10-17 (Q2-4): the Available/Locked spans retired to
		// the shared StatusPill primitive — same states, same positions.
		const pillIdx = page.indexOf('<StatusPill variant="paid" label="Available" />');
		assert.ok(pillIdx > 0 && releasedIdx > pillIdx, 'download action sits in the released region after the pill');
	});

	it('IF-2: locked rows keep their self-explaining treatment untouched', () => {
		assert.match(page, /Unlocks when its invoice is paid —/);
		// AMENDED 2026-10-17 (Q2-4): Locked renders through StatusPill.
		assert.match(page, /<StatusPill variant="pending" label="Locked" \/>/);
	});
});
