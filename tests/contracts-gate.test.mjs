// The contracts API routes' subscription gate (found broken while
// building PR #137, fixed here as its own change):
//
//   - CREATE gated on studioWriteAccess(locals.user) — the auth user
//     never carries subscription_status, so every non-admin agency
//     caller evaluated as status 'none' and was 403'd.
//   - SEND and VOID called requireStudioWriteAccess(locals) — the whole
//     locals object as the "profile", so the gate read an undefined
//     role, treated the caller as non-studio, and never applied.
//
// All three now follow the loaded-profile pattern (the drive/import
// route): getUserRole + loadSubscriptionProfile first, then
// studioWriteAccess on the loaded fields. These pins keep the broken
// call shapes from coming back.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const ROUTES = {
	create: '../src/routes/api/projects/[projectId]/contracts/+server.js',
	send: '../src/routes/api/projects/[projectId]/contracts/[contractId]/send/+server.js',
	void: '../src/routes/api/projects/[projectId]/contracts/[contractId]/void/+server.js'
};

describe('Contracts API — subscription gate loads the profile first', () => {
	for (const [name, rel] of Object.entries(ROUTES)) {
		it(`${name}: loads the subscription profile and gates on it`, async () => {
			const src = await read(rel);
			assert.ok(src.includes('loadSubscriptionProfile'), 'route loads the profile');
			const loadAt = src.indexOf('loadSubscriptionProfile(locals.supabase');
			const gateAt = src.indexOf('studioWriteAccess({');
			assert.ok(loadAt !== -1 && gateAt !== -1 && loadAt < gateAt, 'load precedes the gate');
			assert.ok(
				src.includes('subscription_status: gateProfile?.subscription_status'),
				'the gate reads the LOADED status, not the auth user'
			);
		});
	}

	it('create: no longer gates on the bare auth user', async () => {
		const src = await read(ROUTES.create);
		assert.ok(!src.includes('studioWriteAccess(/** @type {any} */ (locals.user))'),
			'the false-deny call shape is gone');
	});

	it('send + void: no longer pass locals as the profile', async () => {
		for (const rel of [ROUTES.send, ROUTES.void]) {
			const src = await read(rel);
			assert.ok(!src.includes('requireStudioWriteAccess)(locals)'),
				'the no-op call shape is gone');
		}
	});
});
