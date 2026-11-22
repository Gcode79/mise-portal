// action-result.mjs — parse and validate SvelteKit action responses.
//
// Grounded in @sveltejs/kit 2.x behavior: a POST to a named action
// with `Accept: application/json` is answered with a JSON envelope
//   { "type": "success" | "failure" | "redirect" | "error", ... }
// where success/failure carry `data` as a devalue-stringified string
// (kit serializes action results with devalue). A fail(400, ...) from
// an action therefore arrives as an envelope whose own `status`
// field carries the fail() code (the transport status does not —
// a fail() can ride over HTTP 200), so a caller that only checks
// the transport status cannot see
// the app refusing the request. This module resolves the envelope
// (including the devalue payload) and fails closed on any shape it
// does not recognize.
//
// Used by http-verify.mjs for the AUTH sign-in path and by
// otp-probe.mjs for diagnosis. Since the attempt-5 correction,
// the V1–V4 observations also validate envelopes through this
// parser (via vphase.mjs): a fail() rides over HTTP 200, so the
// transport status alone cannot see an action refusing.

// The payload is decoded with the devalue library itself — the
// same library @sveltejs/kit uses to produce it (a top-level
// dependency in the app's lockfile) — never a hand-rolled subset
// that could silently mis-resolve a reference. Any payload devalue
// cannot parse fails closed.
import { parse as devalueParse } from 'devalue';

export function resolveActionData(data) {
	if (data === undefined || data === null) return data;
	if (typeof data === 'object') return data; // already decoded
	if (typeof data !== 'string') throw new Error('action result: unexpected data type');
	try {
		return devalueParse(data);
	} catch {
		throw new Error('action result: data payload is not valid devalue');
	}
}

export async function readActionResult(res, label) {
	const body = await res.json().catch(() => null);
	if (!body || typeof body.type !== 'string') {
		throw new Error(`${label}: unreadable action result (HTTP ${res.status})`);
	}
	if (body.type !== 'success' && body.type !== 'failure') {
		throw new Error(`${label}: unexpected action result type "${body.type}" (HTTP ${res.status})`);
	}
	return { type: body.type, status: body.status ?? res.status, data: resolveActionData(body.data) };
}

// Require a success envelope; on failure, throw carrying the app's
// own error string (the fail() payload's `error` field) so the run
// records WHY the app refused, instead of polling mail for a code
// that was never sent.
export async function expectActionSuccess(res, label) {
	const r = await readActionResult(res, label);
	if (r.type === 'failure') {
		const msg = typeof r.data?.error === 'string' ? r.data.error.slice(0, 200) : 'no error message in result';
		throw new Error(`${label}: app action failed (HTTP ${r.status}) — ${msg}`);
	}
	return r.data;
}

// The verify action returns { success: true, session: <verifyOtp
// data> }, and verifyOtp's data is { user, session }. The result is
// evidence of the intended sign-in only if the user it names is the
// EXACT fixture user — the exact ID and the exact email. A matching
// email with a different ID is a different user and is rejected.
export function assertSessionIdentity(verifyData, expected, label) {
	const user = verifyData?.session?.user;
	if (!user || user.id !== expected.id || user.email !== expected.email) {
		throw new Error(
			`${label}: verify result names ${user ? 'a different identity' : 'no identity'} (expected the exact fixture user id + email)`
		);
	}
	if (!verifyData?.session?.session?.access_token) {
		throw new Error(`${label}: verify result carries no session token`);
	}
}

// GoTrue's /auth/v1/user answer must name the same exact identity —
// ID and email — as the fixture user who set out to sign in.
export function assertAuthenticatedUser(body, expected, label) {
	if (!body || body.id !== expected.id || body.email !== expected.email) {
		throw new Error(
			`${label}: GoTrue names ${body ? 'a different identity' : 'no identity'} (expected the exact fixture user id + email)`
		);
	}
}
