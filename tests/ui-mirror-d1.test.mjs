// tests/ui-mirror-d1.test.mjs
// D1 (locked order, 2026-10-13): the studio dashboard's center composes
// as the preview Overview under ui_mirror — metric tiles + Recent
// Invoices + Vault Files — ADDITIVE above the legacy dashboard, which
// stays fully intact flag-off. The server feeds the composition with
// best-effort recent-invoice / recent-file lists scoped to the studio's
// own projects; soft-deleted files must never surface as Vault rows
// (the convergence build's contract catch, re-pinned here).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const dashServer = await readFile(new URL('../src/routes/dashboard/+page.server.js', import.meta.url), 'utf8');
const dashPage = await readFile(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');

describe('D1 — dashboard Overview data (server)', () => {
	it('returns the mirror composition lists', () => {
		assert.match(dashServer, /mirrorRecentInvoices,/);
		assert.match(dashServer, /mirrorRecentFiles,/);
	});
	it('gates the extra queries on the flag and a studio role', () => {
		assert.match(dashServer, /const uiMirrorEnabled = await isFeatureEnabled\(FLAG_UI_MIRROR\)/);
		assert.match(dashServer, /if \(uiMirrorEnabled && \(role === ROLE_AGENCY \|\| role === ROLE_ADMIN\)/);
	});
	it('scopes both lists to the studio\'s own projects, newest first, capped at 4', () => {
		assert.match(dashServer, /\.in\('project_id', projectIds\)[\s\S]*?\.limit\(4\)/);
	});
	it('never surfaces a soft-deleted file as a Vault row', () => {
		const filesQuery = dashServer.slice(dashServer.indexOf("from('project_files')", dashServer.indexOf('mirrorRecentFiles')));
		assert.match(filesQuery, /\.is\('deleted_at', null\)/);
	});
});

describe('D1 — dashboard Overview composition (page)', () => {
	it('renders the preview composition under the flag: tiles + Recent Invoices + Vault Files', () => {
		assert.match(dashPage, /class="mirror-overview"/);
		assert.match(dashPage, /<h2>Recent Invoices<\/h2>/);
		assert.match(dashPage, /<h2>Vault Files<\/h2>/);
		for (const label of ['Collected', 'Outstanding', 'Overdue', 'Recovered by Mise']) {
			assert.match(dashPage, new RegExp(`<p>${label}</p>`));
		}
	});
	it('rows carry the shared StatusPill language (invoice states + lock/release)', () => {
		assert.match(dashPage, /import StatusPill from '\$lib\/components\/StatusPill\.svelte'/);
		assert.match(dashPage, /variant=\{f\.released_at \? 'released' : 'locked'\}/);
	});
	it('is additive: the legacy dashboard below the composition is untouched', () => {
		assert.match(dashPage, /class="welcome-header"/);
		assert.match(dashPage, /let mirrorShell = \$derived\(data\.uiMirror === true && role !== 'client'\)/);
		assert.match(dashPage, /\{#if mirrorShell && money\}/);
	});
});
