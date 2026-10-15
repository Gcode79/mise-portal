// 4-Lens Board · Queue 2 (project): Q2-3 — the mirror Overview's empty
// states pair their copy with the primary action, gated to the seat
// that can actually perform it (clients keep the plain copy).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');

describe('board queue 2 · project empty states', () => {
	it('Q2-3: the Invoices empty state offers Issue invoice to the issuing seat', () => {
		assert.match(page, /\{#if data\.canIssueInvoice\}\s*<button type="button" class="btn-brand btn-sm" onclick=\{\(\) => openMirrorTab\('invoices'\)\}>Issue invoice<\/button>/);
	});

	it('Q2-3: the Files empty state offers Upload to vault to project managers', () => {
		assert.match(page, /\{#if data\.canManageProject\}\s*<button type="button" class="btn-brand btn-sm" onclick=\{\(\) => openMirrorTab\('vault'\)\}>Upload to vault<\/button>/);
	});

	it('Q2-3: both empties render inside the action row; the copy is unchanged', () => {
		assert.equal((page.match(/<div class="mirror-empty-row">/g) ?? []).length, 2);
		assert.match(page, /<p class="mirror-empty">No invoices yet\.<\/p>/);
		assert.match(page, /<p class="mirror-empty">No files yet\.<\/p>/);
		assert.match(page, /\.mirror-empty-row \{ display: flex; align-items: center; justify-content: space-between;/);
	});
});
