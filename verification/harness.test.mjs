// harness.test.mjs — focused synthetic regression tests for the
// harness's identity validation, action-data decoding, and mail
// failure classification. Pure unit tests: stub fetch
// implementations and hand-built payloads only — no stack, no
// network, no server. Run: node verification/harness.test.mjs
import { stringify as devalueStringify } from 'devalue';
import {
	resolveActionData,
	expectActionSuccess,
	assertSessionIdentity,
	assertAuthenticatedUser
} from './action-result.mjs';
import { fetchMessageList, fetchMessageDetail, snapshotMessageIds, MailError } from './mail-poll.mjs';

const checks = [];
const check = (name, pass, detail) => {
	checks.push({ name, pass });
	console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const throws = (fn) => {
	try {
		fn();
		return false;
	} catch {
		return true;
	}
};
const athrows = async (fn) => {
	try {
		await fn();
		return false;
	} catch {
		return true;
	}
};

// ── Exact identity: ID + email, both sources ────────────────────────
const EXPECTED = { id: '11111111-2222-3333-4444-555555555555', email: 'studio@verify.test' };
const verifyData = (user) => ({ success: true, session: { user, session: { access_token: 'tok' } } });
check('exact fixture id + email passes the verify-result identity check',
	!throws(() => assertSessionIdentity(verifyData({ id: EXPECTED.id, email: EXPECTED.email }), EXPECTED, 't')));
check('wrong user ID with matching email is rejected',
	throws(() => assertSessionIdentity(verifyData({ id: '99999999-8888-7777-6666-555555555555', email: EXPECTED.email }), EXPECTED, 't')));
check('matching user ID with wrong email is rejected',
	throws(() => assertSessionIdentity(verifyData({ id: EXPECTED.id, email: 'other@verify.test' }), EXPECTED, 't')));
check('GoTrue user: exact id + email passes; wrong ID with matching email is rejected',
	!throws(() => assertAuthenticatedUser({ id: EXPECTED.id, email: EXPECTED.email }, EXPECTED, 't')) &&
		throws(() => assertAuthenticatedUser({ id: '99999999-8888-7777-6666-555555555555', email: EXPECTED.email }, EXPECTED, 't')));
// An authenticated identity with no project rights is a VALID
// authentication result: the validator takes no project input at
// all, so a stranger-shaped identity (its own exact id + email)
// passes authentication validation on its own terms.
check('stranger identity validates on its own exact id + email (authentication carries no project claim)',
	!throws(() => assertSessionIdentity(verifyData({ id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', email: 'stranger@verify.test' }),
		{ id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', email: 'stranger@verify.test' }, 't')));

// ── Decoder: the real devalue, round-trip + fail-closed ─────────────
const sessionObj = {
	success: true,
	session: {
		user: { id: EXPECTED.id, email: EXPECTED.email },
		session: { access_token: 'tok', expires_at: 1760000000 }
	}
};
check('devalue round-trip resolves a nested session object exactly',
	JSON.stringify(resolveActionData(devalueStringify(sessionObj))) === JSON.stringify(sessionObj));
check('undecodable payload fails closed',
	throws(() => resolveActionData('this is not devalue {{{')));
{
	const dv = JSON.stringify([{ error: 1 }, 'No account found for this email.']);
	const res = { status: 400, json: async () => ({ type: 'failure', status: 400, data: dv }) };
	let msg = '';
	try {
		await expectActionSuccess(res, 'test login');
	} catch (e) {
		msg = e.message;
	}
	check('failure envelope throws carrying the app error string', msg.includes('No account found for this email.'));
}

// ── Mail failure classification ─────────────────────────────────────
const rejectFetch = async () => {
	throw new Error('connect ECONNREFUSED');
};
const httpFetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
const badJsonFetch = async () => ({
	ok: true,
	status: 200,
	json: async () => {
		throw new Error('unexpected token');
	}
});
const wrongShapeFetch = async () => ({ ok: true, status: 200, json: async () => ({ nope: 1 }) });
const badEntryFetch = async () => ({
	ok: true,
	status: 200,
	json: async () => ({ messages: [{ ID: 5, To: [] }] })
});
const kindOf = async (fn) => {
	try {
		await fn();
		return 'no-throw';
	} catch (e) {
		return e instanceof MailError ? `${e.stage}/${e.kind}` : 'wrong-error';
	}
};
check('list: fetch rejection is transport', (await kindOf(() => fetchMessageList('http://x', rejectFetch))) === 'list/transport');
check('list: non-2xx is http', (await kindOf(() => fetchMessageList('http://x', httpFetch))) === 'list/http');
check('list: malformed JSON is schema', (await kindOf(() => fetchMessageList('http://x', badJsonFetch))) === 'list/schema');
check('list: missing messages array is schema', (await kindOf(() => fetchMessageList('http://x', wrongShapeFetch))) === 'list/schema');
check('list: message without a string ID is schema', (await kindOf(() => fetchMessageList('http://x', badEntryFetch))) === 'list/schema');
check('detail: fetch rejection is detail/transport', (await kindOf(() => fetchMessageDetail('http://x', 'm1', rejectFetch))) === 'detail/transport');
check('detail: non-2xx is detail/http', (await kindOf(() => fetchMessageDetail('http://x', 'm1', httpFetch))) === 'detail/http');
check('detail: malformed JSON is detail/schema', (await kindOf(() => fetchMessageDetail('http://x', 'm1', badJsonFetch))) === 'detail/schema');
check('failed mailbox baseline throws (never an empty snapshot)',
	(await kindOf(() => snapshotMessageIds('http://x', 'a@b.c', rejectFetch))) === 'list/transport');
{
	const goodFetch = async () => ({
		ok: true,
		status: 200,
		json: async () => ({
			messages: [
				{ ID: 'm1', To: [{ Address: 'studio@verify.test' }] },
				{ ID: 'm2', To: [{ Address: 'client@verify.test' }] }
			]
		})
	});
	const ids = await snapshotMessageIds('http://x', 'studio@verify.test', goodFetch);
	check('baseline snapshot keeps only the IDs addressed to the identity', ids.size === 1 && ids.has('m1'));
}


// ── Mail detail schema: the two corrections, focused cases ──────────
const detailFetch = (body) => async () => ({ ok: true, status: 200, json: async () => body });
check('detail: array body is schema (not a plain object)',
	(await kindOf(() => fetchMessageDetail('http://x', 'm1', detailFetch([])))) === 'detail/schema');
check('detail: empty object is schema (no Text or HTML body)',
	(await kindOf(() => fetchMessageDetail('http://x', 'm1', detailFetch({})))) === 'detail/schema');
check('detail: wrong Text field type is schema',
	(await kindOf(() => fetchMessageDetail('http://x', 'm1', detailFetch({ Text: 123, HTML: '' })))) === 'detail/schema');
check('detail: wrong HTML field type is schema',
	(await kindOf(() => fetchMessageDetail('http://x', 'm1', detailFetch({ Text: '', HTML: { x: 1 } })))) === 'detail/schema');
check('detail: fetch failure stays classified (detail/transport)',
	(await kindOf(() => fetchMessageDetail('http://x', 'm1', rejectFetch))) === 'detail/transport');
{
	const body = await fetchMessageDetail('http://x', 'm1', detailFetch({ Text: 'Your code is 482916', HTML: '' }));
	check('detail: a well-formed detail passes with its body intact', body.Text === 'Your code is 482916');
}
const passed = checks.filter((c) => c.pass).length;
console.log(`\n${passed}/${checks.length} harness checks passed`);
process.exit(passed === checks.length ? 0 : 1);
