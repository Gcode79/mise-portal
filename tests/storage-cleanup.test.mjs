// tests/storage-cleanup.test.mjs
//
// Storage-cleanup sweep tests + migration 031 contract tests.
// Pure logic and static scans — no database, no network, no SvelteKit.
// Run with: npm test  (node --test tests/)
//
// The delete_project RPC (migration 031) queues one project_storage_cleanup
// row per orphaned storage object in the same transaction as the row wipe.
// sweepStorageCleanup() deletes the objects and marks rows done. Failures
// stay pending with an attempt count; after MAX_ATTEMPTS rows flip to
// 'failed' — visible in the ledger, never silently dropped.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sweepStorageCleanup, STORAGE_CLEANUP_MAX_ATTEMPTS } from '../src/lib/storageCleanup.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// --- Fake admin client -----------------------------------------------------

function makeAdmin({ rows = [], removeError = null } = {}) {
	const updates = [];
	const state = {
		rows: rows.map((r) => ({ status: 'pending', attempts: 0, ...r })),
		removed: []
	};
	const table = () => ({
		select() {
			return this;
		},
		eq() {
			return this;
		},
		order() {
			return this;
		},
		limit() {
			return this;
		},
		in() {
			return this;
		},
		then(resolve) {
			resolve({ data: state.rows.filter((r) => r.status === 'pending'), error: null });
		},
		update(patch) {
			updates.push(patch);
			return {
				eq: async (_col, id) => {
					const row = state.rows.find((r) => r.id === id);
					if (row) Object.assign(row, patch);
					return { error: null };
				},
				in: async (_col, ids) => {
					for (const row of state.rows) if (ids.includes(row.id)) Object.assign(row, patch);
					return { error: null };
				}
			};
		}
	});
	return {
		_updates: updates,
		_state: state,
		from: () => table(),
		storage: {
			from: (_bucket) => ({
				remove: async (paths) => {
					if (removeError) return { error: new Error(removeError) };
					state.removed.push(...paths);
					return { error: null };
				}
			})
		}
	};
}

const row = (id, overrides = {}) => ({
	id,
	project_id: 'proj-1',
	bucket: 'workspace_files',
	object_path: `proj-1/vault/${id}.pdf`,
	...overrides
});

describe('sweepStorageCleanup', () => {
	it('removes pending objects and marks them done', async () => {
		const admin = makeAdmin({ rows: [row('a'), row('b')] });
		const res = await sweepStorageCleanup(admin, { projectId: 'proj-1' });
		assert.equal(res.ok, true);
		assert.equal(res.cleaned, 2);
		assert.equal(res.failed, 0);
		assert.deepEqual(admin._state.removed.sort(), ['proj-1/vault/a.pdf', 'proj-1/vault/b.pdf']);
		assert.ok(admin._state.rows.every((r) => r.status === 'done'));
	});

	it('returns zeroed result when nothing is pending', async () => {
		const admin = makeAdmin({ rows: [] });
		const res = await sweepStorageCleanup(admin, {});
		assert.deepEqual(res, { ok: true, cleaned: 0, failed: 0 });
		assert.equal(admin._state.removed.length, 0);
	});

	it('keeps rows pending with attempt counts when removal fails', async () => {
		const admin = makeAdmin({ rows: [row('a', { attempts: 2 })], removeError: 'boom' });
		const res = await sweepStorageCleanup(admin, {});
		assert.equal(res.ok, true);
		assert.equal(res.cleaned, 0);
		assert.equal(res.failed, 0);
		const [r] = admin._state.rows;
		assert.equal(r.status, 'pending');
		assert.equal(r.attempts, 3);
		assert.match(r.last_error, /boom/);
	});

	it('flips rows to failed after max attempts — still visible, never dropped', async () => {
		const admin = makeAdmin({
			rows: [row('a', { attempts: STORAGE_CLEANUP_MAX_ATTEMPTS - 1 })],
			removeError: 'down'
		});
		const res = await sweepStorageCleanup(admin, {});
		assert.equal(res.ok, true);
		assert.equal(res.failed, 1);
		const [r] = admin._state.rows;
		assert.equal(r.status, 'failed');
		assert.equal(r.attempts, STORAGE_CLEANUP_MAX_ATTEMPTS);
		assert.match(r.last_error, /down/);
	});

	it('marks malformed rows failed immediately instead of retrying forever', async () => {
		const admin = makeAdmin({ rows: [row('a', { bucket: null })] });
		const res = await sweepStorageCleanup(admin, {});
		assert.equal(res.ok, true);
		assert.equal(res.cleaned, 0);
		assert.equal(admin._state.rows[0].status, 'failed');
		assert.equal(admin._state.removed.length, 0);
	});
});

// --- Migration 031 static contract -----------------------------------------

const migration = readFileSync(join(root, 'migrations', '031_project_delete_rpc.sql'), 'utf8');

describe('migration 031 contract', () => {
	it('uses only SQL comments (// comments abort Postgres with 42601)', () => {
		assert.equal((migration.match(/^\s*\/\//m) || []).length, 0);
	});

	it('defines delete_project as SECURITY DEFINER with a locked search_path', () => {
		assert.match(migration, /security definer/);
		assert.match(migration, /set search_path = public/);
	});

	it('revokes EXECUTE from public, anon, and authenticated (the 024/025 lesson)', () => {
		assert.match(migration, /revoke all on function public\.delete_project\(uuid, uuid, text\) from public/);
		assert.match(migration, /revoke all on function public\.delete_project\(uuid, uuid, text\) from anon, authenticated/);
		assert.match(migration, /grant execute on function public\.delete_project\(uuid, uuid, text\) to service_role/);
	});

	it('re-verifies ownership, typed name, and the paid-invoice guard in-transaction', () => {
		assert.match(migration, /for update/);
		assert.match(migration, /unauthorized/);
		assert.match(migration, /project name confirmation does not match/);
		assert.match(migration, /status = 'paid'/);
		assert.match(migration, /archive it instead/);
	});

	it('queues storage objects from the project_files table only', () => {
		assert.match(migration, /from public\.project_files/);
		assert.match(migration, /project_storage_cleanup/);
	});

	it('never references a workspace_files TABLE (workspace_files is the bucket name — the table does not exist)', () => {
		assert.equal((migration.match(/public\.workspace_files/g) || []).length, 0);
	});

	it('wipes deliverables rows too (legacy approval panel, project-scoped)', () => {
		assert.match(migration, /delete from public\.deliverables where project_id = p_project_id/);
	});

	it('wipes children explicitly with the project row last', () => {
		const deletes = [...migration.matchAll(/delete from public\.(\w+)/g)].map((m) => m[1]);
		const expected = [
			'intake_answers',
			'intake_questions',
			'contracts',
			'retainers',
			'project_invites',
			'project_members',
			'project_milestones',
			'project_files',
			'deliverables',
			'project_activities',
			'invoices',
			'projects'
		];
		assert.deepEqual(deletes, expected);
		assert.ok(!deletes.includes('project_storage_cleanup'), 'ledger rows must survive the wipe');
	});
});

// --- Migration 032 static contract -----------------------------------------
// Bucket-level RLS for workspace_files (storage.objects policies). Static
// scans only — the live behavior (user-keyed upload/remove/signed-url
// against the real schema) still needs a runtime proof after apply.

const migration032 = readFileSync(join(root, 'migrations', '032_workspace_files_storage_rls.sql'), 'utf8');

describe('migration 032 contract', () => {
	it('uses only SQL comments (// comments abort Postgres with 42601)', () => {
		assert.equal((migration032.match(/^\s*\/\//m) || []).length, 0);
	});

	it('defines the entitlement helper as SECURITY DEFINER with a locked search_path', () => {
		assert.match(migration032, /security definer/);
		assert.match(migration032, /set search_path = public/);
	});

	it('covers all four entitlement legs: admin, owning agency, linked client, legacy email client', () => {
		assert.match(migration032, /u\.role = 'admin'/);
		assert.match(migration032, /p\.agency_id = auth\.uid\(\)/);
		assert.match(migration032, /p\.client_id = auth\.uid\(\)/);
		assert.match(migration032, /lower\(p\.client_email\) = lower\(auth\.jwt\(\) ->> 'email'\)/);
	});

	it('scopes every policy to the workspace_files bucket only', () => {
		// Strip SQL comments before counting — a comment references the
		// bucket name descriptively and must not inflate the policy count.
		const codeOnly = migration032.replace(/^--.*$/gm, '');
		const bucketRefs = codeOnly.match(/bucket_id = 'workspace_files'/g) || [];
		assert.equal(bucketRefs.length, 3);
		assert.equal((codeOnly.match(/bucket_id = '/g) || []).length, 3);
	});

	it('grants select, insert, and delete — and deliberately no update', () => {
		assert.match(migration032, /create policy workspace_files_select[\s\S]*?for select to authenticated/);
		assert.match(migration032, /create policy workspace_files_insert[\s\S]*?for insert to authenticated/);
		assert.match(migration032, /create policy workspace_files_delete[\s\S]*?for delete to authenticated/);
		assert.equal((migration032.match(/for update/g) || []).length, 0);
	});

	it('derives the project id from the first path segment and fails closed on malformed keys', () => {
		assert.match(migration032, /\(storage\.foldername\(name\)\)\[1\]/);
		assert.match(migration032, /\^?\[0-9a-fA-F-\]/);
	});

	it('never references a workspace_files TABLE (workspace_files is the bucket name — the table does not exist)', () => {
		assert.equal((migration032.match(/public\.workspace_files/g) || []).length, 0);
	});

	it('revokes helper execute from public, anon, and authenticated', () => {
		assert.match(
			migration032,
			/revoke all on function public\.storage_project_access\(uuid\) from public, anon, authenticated/
		);
	});
});
