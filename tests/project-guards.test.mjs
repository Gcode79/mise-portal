// tests/project-guards.test.mjs
//
// Archived-project predicate tests. Pure logic — no database, no network, no
// SvelteKit. Run with: npm test  (node --test tests/)
//
// Every mutation that writes into a project must fail closed on archived
// projects, and the check must be a JS-property read (never a query filter):
// is_archived may not exist pre-migration-016, and a filter on a missing
// column would 500 while a read of a possibly-undefined property is safe.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isArchivedProject, archivedProjectRedirectTarget, canRunDestructiveControls, SUPPORT_VIEW_BLOCK_REASON } from '../src/lib/projectGuards.js';

describe('isArchivedProject', () => {
	it('returns true when is_archived is set', () => {
		assert.equal(isArchivedProject({ is_archived: true }), true);
	});

	it('returns false when is_archived is false', () => {
		assert.equal(isArchivedProject({ is_archived: false }), false);
	});

	it('returns false when the column is absent (pre-migration-016 safe)', () => {
		assert.equal(isArchivedProject({}), false);
		assert.equal(isArchivedProject({ id: 'p1', project_name: 'Acme' }), false);
	});

	it('returns false for null/undefined projects (never throws)', () => {
		assert.equal(isArchivedProject(null), false);
		assert.equal(isArchivedProject(undefined), false);
	});

	it('treats truthy non-boolean values as archived (matches failIfArchived)', () => {
		assert.equal(isArchivedProject({ is_archived: 1 }), true);
		assert.equal(isArchivedProject({ is_archived: 0 }), false);
		assert.equal(isArchivedProject({ is_archived: null }), false);
	});
});

describe('archivedProjectRedirectTarget', () => {
	it('sends archived projects to the dashboard (restore lives there)', () => {
		assert.equal(archivedProjectRedirectTarget({ is_archived: true }), '/dashboard');
	});

	it('returns null for live projects — the page renders normally', () => {
		assert.equal(archivedProjectRedirectTarget({ is_archived: false }), null);
	});

	it('returns null when the column is absent (pre-migration-016 safe)', () => {
		assert.equal(archivedProjectRedirectTarget({}), null);
		assert.equal(archivedProjectRedirectTarget({ id: 'p1', project_name: 'Acme' }), null);
	});

	it('returns null for null/undefined projects (never throws)', () => {
		assert.equal(archivedProjectRedirectTarget(null), null);
		assert.equal(archivedProjectRedirectTarget(undefined), null);
	});

	it('treats truthy non-boolean values as archived', () => {
		assert.equal(archivedProjectRedirectTarget({ is_archived: 1 }), '/dashboard');
		assert.equal(archivedProjectRedirectTarget({ is_archived: 0 }), null);
	});
});

describe('canRunDestructiveControls (B1, 2026-10-29)', () => {
	it('allows the owning agency (agency_id match)', () => {
		assert.equal(canRunDestructiveControls('agency-1', { agency_id: 'agency-1' }), true);
	});
	it('allows an admin inside its OWN workspace (its id is the agency_id)', () => {
		assert.equal(canRunDestructiveControls('admin-1', { agency_id: 'admin-1' }), true);
	});
	it('blocks an admin inside another studio\'s project (no bypass)', () => {
		assert.equal(canRunDestructiveControls('admin-1', { agency_id: 'agency-1' }), false);
	});
	it('blocks any other non-owner, and never throws on missing data', () => {
		assert.equal(canRunDestructiveControls('agency-2', { agency_id: 'agency-1' }), false);
		assert.equal(canRunDestructiveControls(null, { agency_id: 'agency-1' }), false);
		assert.equal(canRunDestructiveControls('agency-1', null), false);
		assert.equal(canRunDestructiveControls('agency-1', {}), false);
	});
});

describe('SUPPORT_VIEW_BLOCK_REASON', () => {
	it('is the exact locked string (B1 — do not paraphrase)', () => {
		assert.equal(SUPPORT_VIEW_BLOCK_REASON, 'Disabled in read-only support view');
	});
});
