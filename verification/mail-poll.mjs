// mail-poll.mjs — Mailpit access with COMPLETE failure
// classification. Every failure is one of three kinds, at one of two
// stages, and is thrown as a MailError — never swallowed into an
// empty result (the attempt-3 harness treated a failed list call and
// an empty inbox as the same thing):
//
//   stage 'list'   GET /api/v1/messages
//   stage 'detail' GET /api/v1/message/<id>
//   kind 'transport'  the fetch itself rejected (unreachable, reset)
//   kind 'http'       a response arrived with a non-2xx status
//   kind 'schema'     the body was not JSON, or did not match the
//                     shape the caller relies on (list: an object
//                     with a messages array whose entries carry a
//                     string ID and a To array; detail: a plain
//                     object carrying a string Text or HTML body)
//
// Callers decide what a classified failure means (retry within the
// poll window, abort a probe baseline, fail an assertion) — this
// module only guarantees the failure is NAMED, never silent.
export class MailError extends Error {
	constructor(stage, kind, message) {
		super(message);
		this.stage = stage;
		this.kind = kind;
	}
}

async function getJson(fetchImpl, url, stage) {
	let res;
	try {
		res = await fetchImpl(url);
	} catch (e) {
		throw new MailError(stage, 'transport', `${stage} request failed (transport): ${e.message}`);
	}
	if (!res.ok) {
		throw new MailError(stage, 'http', `${stage} request returned HTTP ${res.status}`);
	}
	try {
		return await res.json();
	} catch {
		throw new MailError(stage, 'schema', `${stage} response was not valid JSON`);
	}
}

export async function fetchMessageList(mailUrl, fetchImpl = fetch) {
	const body = await getJson(fetchImpl, `${mailUrl}/api/v1/messages?limit=50`, 'list');
	if (!body || !Array.isArray(body.messages)) {
		throw new MailError('list', 'schema', 'list response has no messages array');
	}
	for (const m of body.messages) {
		if (!m || typeof m.ID !== 'string' || !Array.isArray(m.To)) {
			throw new MailError('list', 'schema', 'a listed message lacks a string ID or a To array');
		}
	}
	return body.messages;
}

export async function fetchMessageDetail(mailUrl, id, fetchImpl = fetch) {
	const body = await getJson(fetchImpl, `${mailUrl}/api/v1/message/${id}`, 'detail');
	// Correction 1 — shape: a message detail is a PLAIN object. An
	// array satisfies `typeof === 'object'` but is not a detail; the
	// previous check let one through.
	if (!body || typeof body !== 'object' || Array.isArray(body)) {
		throw new MailError('detail', 'schema', 'message detail was not a plain object');
	}
	// Correction 2 — fields: callers extract the code from Text/HTML.
	// A present body field must be a string (any other type would be
	// silently coerced by the caller's string interpolation), and at
	// least one of them must be present as a string — an empty object
	// is not a message detail and must never read as "a message with
	// no code in it".
	for (const field of ['Text', 'HTML']) {
		if (body[field] !== undefined && typeof body[field] !== 'string') {
			throw new MailError('detail', 'schema', `message detail field ${field} was not a string`);
		}
	}
	if (typeof body.Text !== 'string' && typeof body.HTML !== 'string') {
		throw new MailError('detail', 'schema', 'message detail carries no Text or HTML body');
	}
	return body;
}

// The message IDs currently addressed to an identity. Throws a
// classified MailError on any failure — a caller establishing a
// correlation baseline MUST NOT proceed on a failed snapshot (any
// message could then be misread as new), so this never degrades to
// an empty set.
export async function snapshotMessageIds(mailUrl, email, fetchImpl = fetch) {
	const msgs = await fetchMessageList(mailUrl, fetchImpl);
	const needle = email.toLowerCase();
	return new Set(
		msgs.filter((m) => JSON.stringify(m.To).toLowerCase().includes(needle)).map((m) => m.ID)
	);
}

export const addressedTo = (m, email) =>
	JSON.stringify(m.To || []).toLowerCase().includes(email.toLowerCase());
