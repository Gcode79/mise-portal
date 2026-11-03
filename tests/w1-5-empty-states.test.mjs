// tests/w1-5-empty-states.test.mjs
//
// W1-5: no dead-end zero states on studio+admin surfaces — every empty
// state carries its primary action wired to the existing flow, or (for
// client viewers) an explanation. The wave-plan census predated several
// fixes that landed with the mirror work; these pins lock BOTH the
// sites this PR repaired and the already-compliant sites it verified,
// so a future refactor cannot quietly re-bare any of them.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const project = read('../src/routes/project/[id]/+page.svelte');
const dashboard = read('../src/routes/dashboard/+page.svelte');
const dashId = read('../src/routes/dashboard/[id]/+page.svelte');
const rail = read('../src/lib/components/ActivityRail.svelte');

describe('repaired in W1-5', () => {
	it('vault tab empty state: studio gets the upload action in-state (same fv-file flow)', () => {
		assert.match(project, /Your vault is empty\. Upload deliverables/);
		assert.match(project, /\{#if !isClientViewer && data\.canIssueInvoice\}\s*\n\s*<label class="btn-dark btn-sm" for="fv-file">Upload to vault<\/label>/);
	});
	it('invoices tab empty state: studio action mirrors the tab logic (issue when onboarded, connect otherwise)', () => {
		assert.match(project, /onclick=\{\(\) => \(showIssueForm = true\)\}>Issue invoice<\/button>/);
		assert.match(project, /<a href="\/settings" class="btn-dark btn-sm">Connect Stripe to issue invoices<\/a>/);
	});
	it('dashboard/[id] invoices note links to the portal invoices tab (hash selects the tab)', () => {
		assert.match(dashId, /href=\{`\/project\/\$\{project\.id\}#invoices`\}/);
	});
	it('ActivityRail empty copy is role-aware (client: explanation; studio: what creates activity)', () => {
		assert.match(rail, /\{#if isClient\}No activity yet\. Updates from your studio will appear here\.\{:else\}No activity yet\. Upload a file, issue an invoice, or send a contract/);
	});
});

describe('verified compliant — regression pins', () => {
	it('overview mirror cards keep their role-gated actions', () => {
		assert.match(project, /\{#if data\.canIssueInvoice\}\s*\n\s*<button type="button" class="btn-brand btn-sm" onclick=\{\(\) => openMirrorTab\('invoices'\)\}>Issue invoice<\/button>/);
		assert.match(project, /\{#if data\.canManageProject\}\s*\n\s*<button type="button" class="btn-brand btn-sm" onclick=\{\(\) => openMirrorTab\('vault'\)\}>Upload to vault<\/button>/);
	});
	it('dashboard workspace card keeps its New project header action above the empty text', () => {
		assert.match(dashboard, /<a class="da-new" href="\/dashboard\/new" onclick={npTrigger}>\+ New project<\/a>/);
	});
	it('contracts tab keeps its New contract header toggle', () => {
		assert.match(project, /showCreateForm \? 'Close' : 'New contract'/);
	});
	it('client viewers still get explanation-only copy in the tabs', () => {
		assert.match(project, /\{#if isClientViewer\}No files yet\. Files your studio shares with you appear here/);
		assert.match(project, /\{#if isClientViewer\}No invoices yet\. When your studio sends you an invoice, it appears here\./);
	});
});
