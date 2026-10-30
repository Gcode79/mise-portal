// tests/project-deletion.test.mjs
//
// Project deletion guard tests. Pure logic — no database, no network, no
// SvelteKit. Run with: npm test  (node --test tests/)
//
// The deleteProject server action re-runs validateProjectDeletion on every
// request; the client-side button state is UX only and never authoritative.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { validateProjectDeletion, PROJECT_DELETE_CHILD_TABLES } from '../src/lib/projectDeletion.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const migration031 = readFileSync(join(repoRoot, 'migrations/031_project_delete_rpc.sql'), 'utf8');
const migration059 = readFileSync(join(repoRoot, 'migrations/059_delete_project_owner_only.sql'), 'utf8');

describe('validateProjectDeletion', () => {
	it('allows deletion when the typed name matches exactly and no paid invoices exist', () => {
		assert.equal(
			validateProjectDeletion({ expectedName: 'Acme Redesign', typedName: 'Acme Redesign', paidInvoiceCount: 0 }),
			null
		);
	});

	it('blocks when the typed name does not match', () => {
		assert.equal(
			validateProjectDeletion({ expectedName: 'Acme Redesign', typedName: 'acme redesign', paidInvoiceCount: 0 }),
			'Type the project name exactly to confirm deletion.'
		);
	});

	it('trims surrounding whitespace before comparing', () => {
		assert.equal(
			validateProjectDeletion({ expectedName: '  Acme Redesign ', typedName: 'Acme Redesign', paidInvoiceCount: 0 }),
			null
		);
	});

	it('blocks when the typed name is empty', () => {
		assert.equal(
			validateProjectDeletion({ expectedName: 'Acme Redesign', typedName: '', paidInvoiceCount: 0 }),
			'Type the project name exactly to confirm deletion.'
		);
	});

	it('blocks deletion when any paid invoice exists, even with a matching name', () => {
		assert.equal(
			validateProjectDeletion({ expectedName: 'Acme Redesign', typedName: 'Acme Redesign', paidInvoiceCount: 1 }),
			'This project has paid invoices, so deletion is blocked to protect financial records. Archive it instead.'
		);
	});

	it('checks the typed name before the financial guard', () => {
		assert.equal(
			validateProjectDeletion({ expectedName: 'Acme Redesign', typedName: 'wrong', paidInvoiceCount: 3 }),
			'Type the project name exactly to confirm deletion.'
		);
	});

	it('treats null/undefined inputs as blocked', () => {
		assert.equal(
			validateProjectDeletion({ expectedName: null, typedName: 'x', paidInvoiceCount: 0 }),
			'Type the project name exactly to confirm deletion.'
		);
		assert.equal(
			validateProjectDeletion({ expectedName: undefined, typedName: undefined, paidInvoiceCount: 0 }),
			'Type the project name exactly to confirm deletion.'
		);
	});
});

describe('PROJECT_DELETE_CHILD_TABLES', () => {
	it('covers the known project child tables, invoices included', () => {
		for (const table of [
			'invoices',
			'contracts',
			'retainers',
			'project_invites',
			'project_members',
			'intake_questions',
			'intake_answers',
			'project_files',
			'deliverables',
			'project_milestones',
			'project_activities'
		]) {
			assert.ok(PROJECT_DELETE_CHILD_TABLES.includes(table), `missing child table: ${table}`);
		}
	});

	it('lists each table exactly once', () => {
		assert.equal(new Set(PROJECT_DELETE_CHILD_TABLES).size, PROJECT_DELETE_CHILD_TABLES.length);
	});

	it('never lists projects itself (the project row is deleted last, separately)', () => {
		assert.ok(!PROJECT_DELETE_CHILD_TABLES.includes('projects'));
	});

	it('matches migration 031 wipe list exactly (app contract and RPC must never drift)', () => {
		const deletes = [...migration031.matchAll(/delete from public\.(\w+)/g)].map((m) => m[1]);
		assert.deepEqual(deletes, [...PROJECT_DELETE_CHILD_TABLES, 'projects']);
	});

	it('migration 059 keeps the same wipe and makes the RPC owner-only (B1)', () => {
		const deletes = [...migration059.matchAll(/delete from public\.(\w+)/g)].map((m) => m[1]);
		assert.deepEqual(deletes, [...PROJECT_DELETE_CHILD_TABLES, 'projects']);
		assert.match(migration059, /if v_project\.agency_id is distinct from p_actor_id then/);
		assert.doesNotMatch(migration059, /v_role is distinct from 'admin'/);
	});
});
