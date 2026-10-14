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

describe('D1 — dashboard Overview data (server) — SUPERSEDED by dashboard alignment', () => {
	// The alignment batch (demo spec surface 1) retired D1's dashboard
	// feeds: the Recent Invoices / Vault Files composition lives on the
	// PROJECT Overview (its own load; the soft-delete guard is pinned by
	// that page's queries + the C1/V1 tests). What remains pinned here:
	// the dashboard no longer runs or returns the retired queries.
	it('the retired feeds are gone (no queries, no return fields)', () => {
		assert.doesNotMatch(dashServer, /mirrorRecentInvoices = |mirrorRecentFiles = |mirrorRecentInvoices,\n|mirrorRecentFiles,\n/);
	});
});

describe('D1 — dashboard Overview composition (page)', () => {
	it('the metric labels survive into the aligned stat row (composition: ui-mirror-dash.test)', () => {
		assert.match(dashPage, /class="mirror-overview"/);
		for (const label of ['Collected', 'Outstanding', 'Overdue', 'Recovered by Mise']) {
			assert.match(dashPage, new RegExp(`<p>${label}</p>`));
		}
		assert.doesNotMatch(dashPage, /<h2>Recent Invoices<\/h2>/);
		assert.doesNotMatch(dashPage, /<h2>Vault Files<\/h2>/);
	});
	it('rows carry the shared StatusPill language', () => {
		assert.match(dashPage, /import StatusPill from '\$lib\/components\/StatusPill\.svelte'/);
	});
	it('is additive: the legacy dashboard below the composition is untouched', () => {
		assert.match(dashPage, /class="welcome-header"/);
		assert.match(dashPage, /let mirrorShell = \$derived\(data\.uiMirror === true && role !== 'client'\)/);
		assert.match(dashPage, /\{#if mirrorShell && money\}/);
	});
});
