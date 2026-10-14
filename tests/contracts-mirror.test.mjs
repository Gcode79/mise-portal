// PR-E — Contracts window mirror. The demo's window grammar
// transposed onto our contracts: one surface (no nested cards),
// contracts as paper documents, creation behind an action, and
// the client's Approve / Request Revision as a floating bar over
// the document view. Behavior and server paths are unchanged —
// these pins hold the structure the mirror promises.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const agreements = page.slice(page.indexOf('id="section-agreements"'), page.indexOf('<style>'));

describe('PR-E — Contracts window mirror', () => {
	it('the create form is NOT the window face: it renders only behind the New contract action', () => {
		assert.match(page, /let showCreateForm = \$state\(false\)/);
		assert.match(page, /\{#if data\.canIssueInvoice && showCreateForm\}\s*<form method="POST" action="\?\/createContract"/);
		assert.match(page, /onclick=\{\(\) => \(showCreateForm = !showCreateForm\)\} aria-expanded=\{showCreateForm\}/);
		assert.match(page, /\{showCreateForm \? 'Close' : 'New contract'\}/);
	});
	it('the intake form follows the same grammar: list first, form behind Add question', () => {
		assert.match(page, /let showIntakeForm = \$state\(false\)/);
		assert.match(page, /\{#if data\.canIssueInvoice && showIntakeForm\}\s*<form method="POST" action="\?\/addIntakeQuestion"/);
		assert.match(page, /\{showIntakeForm \? 'Close' : 'Add question'\}/);
	});
	it('contracts render as paper document cards, not form rows', () => {
		assert.match(page, /<li class="contract-card">/);
		assert.match(page, /\.contract-card \{\s*background: #fff;/);
		assert.match(page, /#section-agreements \.retainer-section \{\s*background: transparent;\s*border: none;/);
	});
	it('the agreement opens as a document inside the card — no disclosure-under-a-form', () => {
		assert.match(page, /class="contract-read-toggle" aria-expanded=\{openContractId === c\.id\}/);
		assert.match(page, /\{#if openContractId === c\.id\}\s*<div class="contract-doc">/);
		assert.ok(!agreements.includes('<details class="contract-body">'), 'the agreement <details> presentation is gone');
	});
	it('the client action bar floats over the document view in the pending-approval state', () => {
		assert.match(page, /class:preview-foot-float=\{!vaultPreview && data\.deliverable\?\.status === 'pending_approval' && isClientViewer && !form\?\.revisionSent\}/);
		assert.match(page, /\.preview-foot-float \{\s*position: absolute;/);
	});
	it('every contract/intake/approval server path is preserved', () => {
		for (const a of ['createContract', 'sendContract', 'voidContract', 'signContract', 'addIntakeQuestion', 'deleteIntakeQuestion', 'submitIntake', 'approve', 'requestRevision', 'unapprove'])
			assert.ok(page.includes(`action="?/${a}"`), `?/${a} form missing`);
	});
});
