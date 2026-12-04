// Auth-hardening candidate tests (R1/R2/R3 + unified identity,
// 2026-12-03). Executed against fake clients — no network.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { logAuthDiagnostic } from '../src/lib/authDiag.js';
import { getUserRole, resolveUserRole, requireResolvedRoles, ROLE_ADMIN } from '../src/lib/roles.js';
import { canAccessProject } from '../src/lib/vault.js';
import { actions } from '../src/routes/login/+page.server.js';

const UUID = '5dbfa68c-41a3-41d2-85fa-e48c66b3c652';

function captureConsole(fn) {
	const lines = [];
	const orig = console.error;
	console.error = (...a) => lines.push(a.join(' '));
	return Promise.resolve()
		.then(fn)
		.finally(() => { console.error = orig; })
		.then((r) => ({ result: r, lines }));
}

/** Fake supabase client whose users lookup resolves to the given outcome. */
function fakeUsersClient(outcome) {
	return {
		from: () => ({
			select: () => ({
				eq: () => ({
					maybeSingle: async () => outcome,
					single: async () => outcome
				})
			})
		})
	};
}

describe('authDiag (R2)', () => {
	it('keeps a safe provider code and a UUID, emits exactly four fields', async () => {
		const { lines } = await captureConsole(() => logAuthDiagnostic('otp_verify_failed', { code: 'otp_expired', userId: UUID }));
		const rec = JSON.parse(lines[0]);
		assert.deepEqual(Object.keys(rec).sort(), ['code', 'event', 'scope', 'userId']);
		assert.equal(rec.code, 'otp_expired');
		assert.equal(rec.userId, UUID);
	});
	it('collapses an unsafe code and a non-UUID id — nothing sensitive can ride the record', async () => {
		const { lines } = await captureConsole(() =>
			logAuthDiagnostic('x', { code: 'leak: user@example.com token=abc', userId: 'user@example.com' })
		);
		const rec = JSON.parse(lines[0]);
		assert.equal(rec.code, 'unspecified');
		assert.equal(rec.userId, null);
		assert.ok(!lines[0].includes('@'));
	});
});

describe('resolveUserRole (R1)', () => {
	it('a real admin row resolves as admin', async () => {
		const r = await resolveUserRole(fakeUsersClient({ data: { role: 'admin' }, error: null }), { id: UUID });
		assert.deepEqual(r, { role: 'admin', resolved: true, code: 'ok' });
	});
	it('a missing row is a legitimate pre-grant client — resolved', async () => {
		// .single() surfaces a missing row as PGRST116.
		const r = await resolveUserRole(fakeUsersClient({ data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } }), { id: UUID });
		assert.deepEqual(r, { role: 'client', resolved: true, code: 'no_row_pre_grant' });
	});
	it('a lookup ERROR is unresolved (distinct from a client role) and diagnosed by code', async () => {
		const { result: r, lines } = await captureConsole(() =>
			resolveUserRole(fakeUsersClient({ data: null, error: { code: '42501', message: 'permission denied for table users' } }), { id: UUID })
		);
		assert.equal(r.resolved, false);
		assert.equal(r.role, 'client');
		assert.ok(lines.some((l) => l.includes('role_resolution_failed') && l.includes('42501')));
		assert.ok(!lines.join(' ').includes('permission denied'), 'provider message must not be logged');
	});
	it('getUserRole keeps its legacy contract on top of the resolution', async () => {
		assert.equal(await getUserRole(fakeUsersClient({ data: { role: 'agency' }, error: null }), { id: UUID }), 'agency');
		assert.equal(await getUserRole(fakeUsersClient({ data: null, error: { code: '500' } }), { id: UUID }), 'client');
		assert.equal(await getUserRole(fakeUsersClient({ data: null, error: null }), null), null);
	});
	it('requireResolvedRoles denies unresolved at the gate and admits a resolved admin', () => {
		assert.throws(() => requireResolvedRoles({ role: 'admin', resolved: false }, [ROLE_ADMIN]), (e) => e.status === 403);
		assert.throws(() => requireResolvedRoles({ role: 'client', resolved: true }, [ROLE_ADMIN]), (e) => e.status === 403);
		assert.equal(requireResolvedRoles({ role: 'admin', resolved: true }, [ROLE_ADMIN]), 'admin');
	});
});

describe('canAccessProject (R1 gate behavior)', () => {
	it('an unresolved role lookup denies even when the client email matches', async () => {
		const project = { id: 'p1', agency_id: 'edfc5e09-da1c-4a8d-953f-7d21902c9639', client_email: 'person@example.com' };
		const user = { id: UUID, email: 'person@example.com' };
		const verdict = await canAccessProject(fakeUsersClient({ data: null, error: { code: '503', message: 'upstream' } }), user, project, fakeUsersClient({ data: null, error: null }));
		assert.equal(verdict.allowed, false);
		assert.equal(verdict.unresolved, true);
	});
});

describe('login verify (R3 + R2)', () => {
	function verifyRequest() {
		const fd = new FormData();
		fd.set('email', 'person@example.com');
		fd.set('token', '123456');
		return new Request('http://localhost/login?/verify', { method: 'POST', body: fd });
	}
	it('a verify response with NO session is a failure, never a success', async () => {
		const locals = { supabase: { auth: { verifyOtp: async () => ({ data: { session: null, user: null }, error: null }) } } };
		const { result, lines } = await captureConsole(() => actions.verify({ request: verifyRequest(), locals }));
		assert.equal(result?.status, 400);
		assert.ok(lines.some((l) => l.includes('otp_session_missing')));
	});
	it('a verify response WITH a session succeeds as before', async () => {
		const session = { access_token: 'tok', user: { id: UUID } };
		const locals = { supabase: { auth: { verifyOtp: async () => ({ data: { session, user: { id: UUID } }, error: null }) } } };
		const result = await actions.verify({ request: verifyRequest(), locals });
		assert.equal(result?.success, true);
	});
	it('a provider error fails with the generic message and logs only the code', async () => {
		const locals = { supabase: { auth: { verifyOtp: async () => ({ data: { session: null }, error: { code: 'otp_expired', message: 'token has expired for person@example.com' } }) } } };
		const { result, lines } = await captureConsole(() => actions.verify({ request: verifyRequest(), locals }));
		assert.equal(result?.status, 400);
		assert.ok(lines.some((l) => l.includes('otp_verify_failed') && l.includes('otp_expired')));
		assert.ok(!lines.join(' ').includes('@'), 'no address may reach the diagnostic log');
	});
});

describe('unified identity semantics (hooks)', () => {
	it('hooks resolves the user record by auth UUID, never by email', () => {
		const hooks = readFileSync(new URL('../src/hooks.server.js', import.meta.url), 'utf8');
		assert.ok(!hooks.includes(".eq('email', sessionUser.email)"), 'email-keyed lookup must be gone');
		assert.ok(hooks.includes(".eq('id', sessionUser.id)"), 'UUID-keyed lookup must be present');
	});
});
