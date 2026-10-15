// MSG-1: in the project Messages thread, BOTH directions rendered
// left — no row ever carried the `own` class. Root cause: the
// template compares msg.sender_id === data.userId, but NO load
// supplied userId, so the comparison ran against undefined. The
// messages API stamps sender_id from locals.user.id (the session
// id — the same id space as public.users.id for these accounts);
// the fix is the project load surfacing that same id. These pins
// exercise the comparison against the REAL shapes measured in
// production (QC, project 5f0c1d2a): studio sender_id
// edfc5e09-da1c-4a8d-953f-7d21902c9639, client sender_id
// 68a0c9d5-… — not a synthetic equal-ids fixture.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const load = await readFile(new URL('../src/routes/project/[id]/+page.server.js', import.meta.url), 'utf8');
const api = await readFile(new URL('../src/routes/api/projects/[id]/messages/+server.js', import.meta.url), 'utf8');

// The predicate exactly as the template evaluates it.
const isOwn = (msg, pageData) => msg.sender_id === pageData.userId;

// Real payload shapes (production measurement, QC 2026-10-14).
const STUDIO_ID = 'edfc5e09-da1c-4a8d-953f-7d21902c9639';
const CLIENT_ID = '68a0c9d5-0000-4000-8000-000000000000'; // prefix as measured; full value immaterial — only (in)equality matters
const ROWS = [
	{ sender_id: STUDIO_ID, sender_role: 'studio' },
	{ sender_id: STUDIO_ID, sender_role: 'studio' },
	{ sender_id: CLIENT_ID, sender_role: 'client' }
];

describe('MSG-1 — own-message detection in one id space', () => {
	it('the project load supplies userId from locals.user.id (guarded form; the success return is unreachable without a user)', () => {
		assert.match(load, /userId: locals\.user\?\.id \?\? null/);
	});
	it('the messages API stamps sender_id from the SAME source (locals.user.id)', () => {
		assert.match(api, /senderId: locals\.user\.id/);
	});
	it('template binds own + optimistic sends to data.userId', () => {
		assert.ok(page.includes('class:own={msg.sender_id === data.userId}'));
		assert.ok(page.includes('sender_id: data.userId,'));
	});
	it('studio seat: studio rows are own, the client row is not', () => {
		const pageData = { userId: STUDIO_ID };
		assert.deepEqual(ROWS.map((m) => isOwn(m, pageData)), [true, true, false]);
	});
	it('client seat (mirror image): the client row is own, studio rows are not', () => {
		const pageData = { userId: CLIENT_ID };
		assert.deepEqual(ROWS.map((m) => isOwn(m, pageData)), [false, false, true]);
	});
	it('NEGATIVE CONTROL — the pre-fix shape (userId absent) marks nothing own', () => {
		const pageData = {}; // data.userId === undefined, the shipped defect
		assert.deepEqual(ROWS.map((m) => isOwn(m, pageData)), [false, false, false]);
	});
});
