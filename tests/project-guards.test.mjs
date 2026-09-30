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

import { isArchivedProject } from '../src/lib/projectGuards.js';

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
