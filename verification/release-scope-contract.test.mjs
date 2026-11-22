// release-scope-contract.test.mjs — the release-scope premise
// behind V3's still-locked check, pinned against the candidate's
// own release rule.
//
// The rule (migration 014's header, implemented by the
// apply_invoice_payment RPC as revised in migration 021): a
// GENERAL invoice (no milestone) releases the project's locked
// vault files that carry NO milestone assignment; a file
// assigned to a milestone releases ONLY when that milestone's
// own invoice is paid. Attempt 7 proved the first half the hard
// way: its unassigned file 2 was released by the general
// invoice alongside file 1, so the "still-locked" check had no
// locked file to refuse. The corrected fixture assigns file 2
// to an unpaid milestone no invoice references.
//
// The predicate below MIRRORS the RPC's WHERE branch (021,
// the released CTE) so the fixture shapes can be evaluated
// locally; source pins tie the mirror to the SQL text, so a
// drift in either fails this suite. The live behavior itself
// is asserted by the run's premise records (V2, before/after
// payment) and V3's refusal — not by this file.
// Run: node --test verification/release-scope-contract.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql021 = readFileSync(new URL('../migrations/021_refund_dispute_states.sql', import.meta.url), 'utf8');
const sql014 = readFileSync(new URL('../migrations/014_milestone_gated_releases.sql', import.meta.url), 'utf8');
const fixtures = readFileSync(new URL('./fixtures.mjs', import.meta.url), 'utf8');

// Mirror of 021's release UPDATE conditions (one branch per
// invoice kind), over the columns the fixture controls.
const releases = (file, invoice) =>
	file.is_vault === true && file.released_at === null && file.deleted_at === null &&
	(invoice.milestone_id != null
		? file.milestone_id === invoice.milestone_id
		: file.milestone_id === null);

const generalInvoice = { milestone_id: null };
const vaultFile = (milestone_id) => ({ is_vault: true, released_at: null, deleted_at: null, milestone_id });

test('source pins: the RPC branch text and the 014 rule the mirror stands on', () => {
	assert.match(sql021, /v_milestone_id is not null and milestone_id = v_milestone_id/);
	assert.match(sql021, /v_milestone_id is null and milestone_id is null/);
	assert.match(sql021, /released_at is null/);
	assert.match(sql021, /deleted_at is null/);
	assert.match(sql014, /A file assigned to a milestone NEVER releases via a general invoice/);
});

test('the corrected premise: the general invoice releases file 1 and cannot release file 2', () => {
	assert.equal(releases(vaultFile(null), generalInvoice), true, 'file 1 (unassigned) is in the general scope');
	assert.equal(releases(vaultFile('milestone-1'), generalInvoice), false, 'file 2 (milestone-assigned) is outside it');
});

test('CONTROL — attempt 7 shape: an unassigned second file IS eligible for general-invoice release', () => {
	// This is why attempt 7's V3 check failed: with no milestone
	// assignment, file 2 sat squarely in the general scope.
	assert.equal(releases(vaultFile(null), generalInvoice), true);
});

test('the only key for file 2 is its own milestone invoice', () => {
	assert.equal(releases(vaultFile('milestone-1'), { milestone_id: 'milestone-1' }), true);
	assert.equal(releases(vaultFile('milestone-1'), { milestone_id: 'milestone-2' }), false, "a different milestone's invoice does not release it");
});

test('trashed or already-released files never release again', () => {
	assert.equal(releases({ ...vaultFile(null), deleted_at: '2026-01-01' }, generalInvoice), false);
	assert.equal(releases({ ...vaultFile(null), released_at: '2026-01-01' }, generalInvoice), false);
	assert.equal(releases({ ...vaultFile(null), is_vault: false }, generalInvoice), false);
});

test('fixture linkage: file 2 carries the milestone; the invoice carries none; the milestone is unpaid', () => {
	assert.match(fixtures, /filePayload\(ids\.fileId2, 'verify-image-two\.png', ids\.milestoneId\)/);
	assert.match(fixtures, /filePayload\(ids\.fileId1, 'verify-image-one\.png'\)/);
	const milestoneBlock = fixtures.slice(fixtures.indexOf("table: 'project_milestones'"), fixtures.indexOf("table: 'project_milestones'") + 500);
	assert.match(milestoneBlock, /status: 'pending'/);
	assert.equal(milestoneBlock.includes('paid_at'), true, 'the only paid_at mention is the comment recording it stays NULL');
	assert.equal(/paid_at:/.test(milestoneBlock.replace(/\/\/[^\n]*/g, '')), false, 'no paid_at value is set');
	const invoiceBlock = fixtures.slice(fixtures.indexOf("table: 'invoices'"), fixtures.indexOf("table: 'invoices'") + 800);
	assert.equal(invoiceBlock.includes('milestone_id'), false, 'the paid invoice never references the milestone');
	assert.match(fixtures, /milestoneId: ids\.milestoneId/, 'the milestone id is exported for the harness premise records');
	assert.match(fixtures, /insert\('project_milestones', byTable\('project_milestones'\)\[0\]\)/, 'the milestone row is inserted before the files that reference it');
});
