// tests/ui-mirror-v1.test.mjs
// V1 (locked order, 2026-10-13): the project Overview's Vault card lists
// real FILE ROWS with per-file lock/release state — the preview's
// composition — replacing the "N locked · M released" summary line.
// Rows are drill-ins: the whole row opens the vault panel. Data is the
// already-loaded data.vaultFiles (no new queries).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';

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
		assert.match(page, /\{#if overviewVaultFiles\.length === 0\}\s*<div class="mirror-empty-row">\s*<p class="mirror-empty">No files yet\.<\/p>/); // Q2-3: the empty state now pairs its copy with the Upload action row
	});
	it('row icon treatment carries the canonical D1 values (anchor moved — see note)', () => {
		// Originally this compared against the dashboard's shipped rules
		// directly (D1, the cohesion anchor). The dashboard-alignment batch
		// retired the dashboard's Vault card, so its .mirror-fic copy is
		// gone; the anchor is now the canonical rule text itself, asserted
		// character-for-character — any drift in the project page's rules
		// fails, and changing the canonical values is a conscious act.
		const fic = page.match(/\.mirror-fic \{[^}]*\}/)?.[0];
		const ficOpen = page.match(/\.mirror-fic\.open \{[^}]*\}/)?.[0];
		assert.equal(fic, '.mirror-fic { width: 38px; height: 38px; border-radius: 9px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; background: var(--surface-2); color: var(--ink-3); border: 1px solid var(--border); }');
		assert.equal(ficOpen, '.mirror-fic.open { background: var(--ok-quiet); color: var(--ok); border-color: rgba(74, 222, 128, 0.25); }');
	});
});
