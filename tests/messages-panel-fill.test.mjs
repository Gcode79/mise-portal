// Messages panel fill — the pop-out interior is a flex column and the
// messages section fills it in BOTH dimensions. Regression source:
// Joshua's production screenshot (2026-10-13) — the section rendered at
// its legacy in-page constraints inside the panel: .messages-section
// { max-width: 720px } left ~40% dead space on the right, and
// .message-list { max-height: 60dvh } pushed the composer below the
// panel's bottom edge. The fix is panel-scoped: the in-page rules stay.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');

describe('Messages panel fill', () => {
	it('the panel body is a flex column', () => {
		assert.match(page, /\.mirror-panel-body \{[^}]*display: flex; flex-direction: column;/);
	});

	it('the messages wrapper stretches to fill the body (flex 1, min-height 0)', () => {
		assert.match(
			page,
			/:global\(\.mirror-panel-body > #section-messages\) \{ flex: 1; display: flex; flex-direction: column; min-height: 0; \}/
		);
	});

	it('inside the panel the section drops the 720px cap and spans full width', () => {
		assert.match(
			page,
			/:global\(\.mirror-panel-body \.messages-section\) \{ max-width: none; width: 100%; flex: 1; display: flex; flex-direction: column; min-height: 0; \}/
		);
	});

	it('inside the panel the thread flexes (60dvh cap lifted) and keeps its internal scroll', () => {
		assert.match(page, /:global\(\.mirror-panel-body \.message-list\) \{ flex: 1; max-height: none; min-height: 0; margin-bottom: 0; \}/);
		assert.match(page, /\.message-list \{[^}]*overflow-y: auto;/); // base rule carries the scroll
	});

	it('inside the panel the composer pins to the bottom behind a separating top border', () => {
		assert.match(
			page,
			/:global\(\.mirror-panel-body \.message-form\) \{ flex-shrink: 0; margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var\(--border\); \}/
		);
	});

	it('the in-page rendering keeps its legacy constraints (fix is panel-scoped)', () => {
		assert.match(page, /\.messages-section \{\s*max-width: 720px;\s*\}/);
		assert.match(page, /\.message-list \{[^}]*max-height: 60dvh;/);
	});
});
