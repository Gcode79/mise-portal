// tests/ui-mirror-v1.test.mjs
// V1 (locked order, 2026-10-13): the project Overview's Vault card lists
// real FILE ROWS with per-file lock/release state — the preview's
// composition — replacing the "N locked · M released" summary line.
// Rows are drill-ins: the whole row opens the vault panel. Data is the
// already-loaded data.vaultFiles (no new queries).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');

describe('V1 — Overview Vault file rows', () => {
	it('derives a capped preview list from the loaded vault files', () => {
		assert.match(page, /let overviewVaultPreview = \$derived\(overviewVaultFiles\.slice\(0, 4\)\);/);
	});
	it('the summary count line is gone', () => {
		assert.doesNotMatch(page, /overviewLockedCount/);
		assert.doesNotMatch(page, /locked · \{/);
	});
	it('renders one row per file: lock icon, name, size, per-file pill', () => {
		assert.match(page, /\{#each overviewVaultPreview as f \(f\.id\)\}/);
		assert.match(page, /class="mirror-fic" class:open=\{!!f\.released_at\}/);
		assert.match(page, /\{formatFileSize\(f\.file_size\)\}/);
		assert.match(page, /<StatusPill variant=\{f\.released_at \? 'released' : 'locked'\} label=\{f\.released_at \? 'Released' : 'Locked'\} \/>/);
	});
	it('the whole row is the drill-in to the vault panel', () => {
		assert.match(page, /<button type="button" class="mirror-row mirror-file-row" onclick=\{\(\) => openMirrorTab\('vault'\)\}>/);
	});
	it('an empty vault reads as an empty state, not a zero summary', () => {
		assert.match(page, /\{#if overviewVaultFiles\.length === 0\}\s*<p class="mirror-empty">No files yet\.<\/p>/);
	});
	it('row icon treatment matches the dashboard Overview Vault card (D1 values)', () => {
		assert.match(page, /\.mirror-fic \{ width: 34px; height: 34px;/);
		assert.match(page, /\.mirror-fic\.open \{ color: var\(--gold\); \}/);
	});
});
