// tests/vault-manual-release.test.mjs
//
// ENG-11 regression suite (2026-11-30): the manual "Mark paid & release"
// path must work WITHOUT Stripe and WITHOUT any invoice state, and its
// confirmation must never again depend on a native dialog — a suppressed
// confirm() silently cancelled the release in production (no submission,
// no error, no state change).
//
// Functional half: releaseVaultFile (src/lib/vaultRelease.js) runs against
// an in-memory fake of the Supabase admin client, substituted for
// $lib/supabaseAdmin.js through module hooks (the same pattern as
// hooksSubscriberPulse.integration.test.mjs). $lib/email.js is already
// faked by the shared test hooks. The seeded project has NO invoices and
// NO Stripe objects anywhere — that absence is the point of the test.
//
// Contract half: both manual controls (project page Vault panel and the
// /vault page) must use the in-page armed confirmation, must not gate the
// release on confirm(), and must still post to their existing actions.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFile } from 'node:fs/promises';

// Module substitution — registered BEFORE vaultRelease.js is imported
// (same mechanism as hooksSubscriberPulse.integration.test.mjs).
const fakeAdminModule = `
export function getAdminClient() { return globalThis.__vaultReleaseHarness.admin; }
`;
const substitutionHooks = `
const fakes = {
	'$lib/supabaseAdmin.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeAdminModule))}
};
export async function resolve(specifier, context, nextResolve) {
	if (Object.prototype.hasOwnProperty.call(fakes, specifier)) {
		return { url: fakes[specifier], shortCircuit: true };
	}
	return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(substitutionHooks));

// ---------- fake admin client (in-memory project_files) ----------
function makeFakeAdmin(rows, activities) {
	function builder(table) {
		const filters = [];
		let mode = 'select';
		let updateObj = null;
		const b = {
			select() { if (mode === 'select') mode = 'select'; return b; },
			update(obj) { mode = 'update'; updateObj = obj; return b; },
			insert(row) {
				if (table === 'project_activities') activities.push(row);
				return Promise.resolve({ error: null });
			},
			eq(col, val) { filters.push((r) => r[col] === val); return b; },
			is(col, val) { filters.push((r) => (r[col] ?? null) === val); return b; },
			async maybeSingle() {
				const hit = rows.filter((r) => filters.every((f) => f(r)));
				return { data: hit[0] ?? null, error: null };
			},
			then(resolve) {
				// awaited end of an update chain: apply to matching rows
				const hit = rows.filter((r) => filters.every((f) => f(r)));
				for (const r of hit) Object.assign(r, updateObj);
				resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
			}
		};
		return b;
	}
	return { from: (table) => builder(table) };
}

const FILE_ID = '11111111-1111-1111-1111-111111111111';
const rows = [
	{
		id: FILE_ID,
		project_id: 'proj-1',
		file_name: 'final-file.pdf',
		is_vault: true,
		released_at: null,
		released_by: null,
		deleted_at: null
	}
];
const activities = [];
// No client_email -> moneyEmailRecipients returns [] -> the release
// notification exits early; the release itself must not care.
const project = { id: 'proj-1', agency_id: null, project_name: 'Test Project', client_email: null };
globalThis.__vaultReleaseHarness = { admin: makeFakeAdmin(rows, activities) };

const { releaseVaultFile } = await import('../src/lib/vaultRelease.js');

describe('manual vault release — no Stripe, no invoice', () => {
	it('releases a locked vault file with zero invoice/Stripe state', async () => {
		const res = await releaseVaultFile({ project, fileId: FILE_ID, releasedBy: 'studio-user-1' });
		assert.equal(res.released, true);
		assert.equal(res.fileName, 'final-file.pdf');
		assert.ok(rows[0].released_at, 'released_at is set');
		assert.equal(rows[0].released_by, 'studio-user-1');
	});

	it('writes the vault_release activity entry', () => {
		assert.equal(activities.length, 1);
		assert.equal(activities[0].action_type, 'vault_release');
		assert.equal(activities[0].project_id, 'proj-1');
	});

	it('is idempotent: a second release is a no-op, not an error', async () => {
		const first = rows[0].released_at;
		const res = await releaseVaultFile({ project, fileId: FILE_ID, releasedBy: 'studio-user-1' });
		assert.equal(res.released, false);
		assert.equal(rows[0].released_at, first, 'released_at unchanged');
		assert.equal(activities.length, 1, 'no second activity entry');
	});

	it('refuses a file that is not in this vault', async () => {
		await assert.rejects(
			() => releaseVaultFile({ project, fileId: '99999999-9999-9999-9999-999999999999', releasedBy: 'u' }),
			/File not found in this vault\./
		);
	});
});

describe('manual release controls — no native-dialog gate (ENG-11)', () => {
	it('project page: releaseFile form carries no confirm() gate and uses the armed in-page confirmation', async () => {
		const src = await readFile(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
		assert.ok(!src.includes('Release "${f.file_name}" to the client? This is permanent'), 'old confirm copy is gone');
		const formStart = src.indexOf('action="?/releaseFile"');
		assert.ok(formStart > -1, 'releaseFile form still posts to its action');
		const block = src.slice(formStart, src.indexOf('</form>', formStart));
		assert.ok(!block.includes('confirm('), 'no confirm() on the release form');
		assert.ok(block.includes('releaseConfirmId === f.id'), 'armed state gates the real submit');
		assert.ok(block.includes('Confirm release'), 'explicit confirm step is rendered in-page');
		assert.ok(block.includes('Mark paid &amp; release'), 'the designed control label is unchanged');
	});

	it('vault page: release form carries no confirm() gate and uses the armed in-page confirmation', async () => {
		const src = await readFile(new URL('../src/routes/vault/[projectId]/+page.svelte', import.meta.url), 'utf8');
		assert.ok(!src.includes('This is permanent — the client can download it immediately.`)) e.preventDefault()'), 'old confirm handler is gone');
		const formStart = src.indexOf('action="?/release"');
		assert.ok(formStart > -1, 'release form still posts to its action');
		const block = src.slice(formStart, src.indexOf('</form>', formStart));
		assert.ok(!block.includes('confirm('), 'no confirm() on the release form');
		assert.ok(block.includes('releaseConfirmId === f.id'), 'armed state gates the real submit');
		assert.ok(block.includes('Confirm release'), 'explicit confirm step is rendered in-page');
	});

	it('project server: releaseFile failures are marked for panel display', async () => {
		const src = await readFile(new URL('../src/routes/project/[id]/+page.server.js', import.meta.url), 'utf8');
		const start = src.indexOf('releaseFile: async');
		const block = src.slice(start, src.indexOf('\n};', start));
		assert.ok(block.includes('releaseFailed: true'), 'failures carry the releaseFailed marker');
		assert.ok(block.includes("releaseVaultFile({"), 'still funnels through the single release path');
	});
});
