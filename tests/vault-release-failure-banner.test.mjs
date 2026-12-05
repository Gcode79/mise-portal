// B7 — the /vault page's release failures must surface in a
// role="alert" banner keyed on form.releaseFailed, equivalent to the
// project panel's banner (the PR #213 QA finding tracked as
// goal_f7be141c9770). Before the fix the vault release action returned
// bare { error } payloads and the page had no releaseFailed banner,
// so a failed release had no visible in-page alert.
//
// Executed: the REAL release action runs with $lib/vaultRelease.js
// stubbed (module hooks) and a fake user-scoped client; every failure
// shape must return releaseFailed: true alongside its error. A source
// net pins the banner in the page.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

const fakeReleaseModule = `
export async function releaseVaultFile() {
	const mode = globalThis.__b7Mode;
	if (mode === 'already') return { released: false, fileName: 'final.png' };
	if (mode === 'notfound') throw new Error('File not found in this vault.');
	if (mode === 'boom') throw new Error('database exploded');
	return { released: true, fileName: 'final.png' };
}
`;
const hooks = `
const fakes = {
	'$lib/vaultRelease.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeReleaseModule))}
};
export async function resolve(specifier, context, nextResolve) {
	if (Object.prototype.hasOwnProperty.call(fakes, specifier)) return { url: fakes[specifier], shortCircuit: true };
	return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(hooks));

const { actions } = await import('../src/routes/vault/[projectId]/+page.server.js');

const PROJECT = { id: 'proj1', agency_id: 'studio1', client_email: 'client@example.test' };
function fakeClient() {
	return {
		from: (table) => ({
			select: () => ({
				eq: () => ({
					single: async () => table === 'projects'
						? { data: PROJECT, error: null }
						: { data: { role: 'agency' }, error: null },
					maybeSingle: async () => ({ data: null, error: null })
				})
			})
		})
	};
}
function makeEvent(fileId) {
	const form = new FormData();
	if (fileId) form.set('file_id', fileId);
	return {
		request: { formData: async () => form },
		params: { projectId: 'proj1' },
		locals: { user: { id: 'studio1', email: 'studio@example.test' }, supabase: fakeClient() }
	};
}

describe('B7 — vault release failure banner (server payloads)', () => {
	it('missing file id: 400 carries releaseFailed', async () => {
		globalThis.__b7Mode = 'ok';
		const res = await actions.release(makeEvent(null));
		assert.equal(res.status, 400);
		assert.equal(res.data.releaseFailed, true);
		assert.equal(res.data.error, 'Missing file id.');
	});

	it('already released: 400 carries releaseFailed', async () => {
		globalThis.__b7Mode = 'already';
		const res = await actions.release(makeEvent('file1'));
		assert.equal(res.status, 400);
		assert.equal(res.data.releaseFailed, true);
		assert.equal(res.data.error, 'That file is already released.');
	});

	it('file not found: 404 carries releaseFailed', async () => {
		globalThis.__b7Mode = 'notfound';
		const res = await actions.release(makeEvent('file1'));
		assert.equal(res.status, 404);
		assert.equal(res.data.releaseFailed, true);
		assert.equal(res.data.error, 'File not found in this vault.');
	});

	it('unexpected failure: 500 carries releaseFailed with the generic message', async () => {
		globalThis.__b7Mode = 'boom';
		const res = await actions.release(makeEvent('file1'));
		assert.equal(res.status, 500);
		assert.equal(res.data.releaseFailed, true);
		assert.equal(res.data.error, 'Could not release that file.');
	});

	it('success path is untouched', async () => {
		globalThis.__b7Mode = 'ok';
		const res = await actions.release(makeEvent('file1'));
		assert.equal(res.success, true);
		assert.equal(res.releasedId, 'file1');
	});
});

describe('B7 — page banner (source net)', () => {
	it('the vault page renders the releaseFailed alert banner', () => {
		const src = readFileSync(new URL('../src/routes/vault/[projectId]/+page.svelte', import.meta.url), 'utf8');
		assert.match(src, /\{#if form\?\.releaseFailed && form\?\.error\}<p class="error" role="alert">\{form\.error\}<\/p>\{\/if\}/);
	});
});
