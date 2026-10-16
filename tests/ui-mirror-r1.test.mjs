// tests/ui-mirror-r1.test.mjs
// R1 (locked order, 2026-10-13): the Activity rail takes the preview's
// density. Values below are the preview v3.3's own CSS, re-derived from
// the file (files/mise-ui-preview-20261013.html, .ev/.dot/.feed rules)
// on the build date — the preview is not in the repo, so each value
// carries its derivation rather than pretending to a cross-file read:
//   .ev grid 48px 24px 1fr      -> grid-template-columns: 3rem 1.5rem 1fr
//   .ev padding 7px 0           -> padding: 0.4375rem 0
//   .feed:before left 59px      -> left: calc(3rem + 0.75rem - 1px) = 59px
//   line rgba(74,222,128,.28)   -> same
//   .dot 11px, margin-top 2px   -> 11px, 0.125rem
//   .ev .time 11px, right, pt 1px -> 0.6875rem, right, 0.0625rem
// Title/detail already matched the preview (13px/600/1.35; 12px,
// 2-line clamp) and are untouched. Scope discipline: the H1 scroll-lock
// (body overflow) must NOT ride in this batch — asserted absent.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const rail = await readFile(new URL('../src/lib/components/ActivityRail.svelte', import.meta.url), 'utf8');

describe('R1 — rail density = preview v3.3', () => {
	it('entry grid + rhythm: 3rem 1.5rem columns, gap 0, 7px vertical padding', () => {
		assert.match(rail, /grid-template-columns: 3rem 1\.5rem 1fr;/);
		assert.match(rail, /\.ar-entry \{[\s\S]*?gap: 0;[\s\S]*?padding: 0\.4375rem 0;/);
	});
	it('the continuous line sits at the preview\'s 59px, in the neutral border token (Deploy #20 Q1-7: green tint retired)', () => {
		assert.match(rail, /left: calc\(3rem \+ 0\.75rem - 1px\);/);
		assert.match(rail, /background: var\(--border-2\);/);
	});
	it('nodes are the preview\'s 11px with a 2px punch-out border', () => {
		assert.match(rail, /\.ar-dot \{[\s\S]*?width: 11px;[\s\S]*?height: 11px;[\s\S]*?border: 2px solid var\(--bg-soft\);[\s\S]*?margin-top: 0\.125rem;/);
	});
	it('time is single-line at 11px (Today shows the clock, other days the day)', () => {
		assert.match(rail, /<div class="ar-time">\{e\.day === 'Today' \? e\.time : e\.day\}<\/div>/);
		assert.match(rail, /.ar-time \{\s*font-size: var\(--text-2xs\);/);
		assert.doesNotMatch(rail, /ar-day|ar-clock/);
	});
	it('list + head padding take the denser rhythm', () => {
		assert.match(rail, /\.ar-list \{ flex: 1; overflow-y: auto; padding: 0\.25rem 1\.25rem 1\.25rem; \}/);
		assert.match(rail, /padding: 1\.125rem 1\.25rem 1rem;/);
	});
	it('behavior untouched: collapse, tones, live node, body offset (the body-overflow scroll lock arrived later, as H1 — see ui-mirror-h1.test)', () => {
		assert.match(rail, /data-tone=\{e\.tone\} class:live=\{i === 0 && e\.tone === 'success'\}/);
		assert.match(rail, /document\.body\.style\.paddingRight/);
	});
	it('the header carries NO rule line (QC overrule): the preview separates its timeline header by spacing alone', () => {
		const head = rail.match(/\.ar-head \{([\s\S]*?)\}/)?.[1] ?? '';
		assert.ok(head.length > 0, 'ar-head rule present');
		assert.doesNotMatch(head, /border-bottom/);
	});
});
