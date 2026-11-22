// otp-probe.mjs — DIAGNOSTIC ONLY. Used by the bounded reproduction
// (verification/repro-diagnose.sh) to bisect the attempt-3 AUTH
// failure. It is never imported by http-verify.mjs and never called
// by run.sh; the verification's sign-in always goes through the
// app's own actions.
//
// This probe REPORTS OBSERVATIONS ONLY. It draws no conclusion
// about which layer failed: a missing correlated message, a GoTrue
// error code, and a failure envelope are three separate facts, and
// what any combination of them establishes is a judgment for the
// review that reads this output — not for the probe.
//
// Exit status: 0 = the probe executed and its observations are
// complete (whatever they show). 3 = EXECUTION failure — the probe
// could not observe: the mailbox baseline failed, the OTP request
// itself failed in transport, or every mail list call failed. A
// failed baseline ABORTS the probe before any OTP request is made:
// without a trustworthy "before" snapshot, correlation is
// meaningless and any later message could be misread as new.
//
// Distinct identities + message correlation: each mode signs in a
// DIFFERENT fixture user, so a message in Mailpit is attributable
// to exactly one probe. Before its request, a probe snapshots the
// IDs of messages already addressed to its identity; afterwards it
// polls for an addressed message whose ID is NOT in that snapshot —
// the correlated message — and reports that message's ID, whether a
// subject is present, and whether a 6-digit code is present
// (booleans only). Mail failures are classified by mail-poll.mjs
// (transport / http / schema, list or detail stage) and counted.
//
// Modes:
//   (default)  App probe (PROBE_APP_EMAIL, default
//              studio@verify.test): POST the app's real
//              /login?/login action; report HTTP status, the
//              action-result envelope type, and on failure the app's
//              own error string; then the correlated-mail poll.
//   --direct   Delivery probe (PROBE_DIRECT_EMAIL, default
//              client@verify.test): POST GoTrue's /auth/v1/otp
//              directly (publishable key, should_create_user=false);
//              report HTTP status and GoTrue's error code if any;
//              then the correlated-mail poll.
//
// The probe NEVER prints message bodies, codes, tokens, or cookies.
// Env: PROBE_APP_EMAIL, PROBE_DIRECT_EMAIL, APP_URL, SUPABASE_URL,
// PUBLIC_SUPABASE_ANON_KEY, MAILPIT_URL.
import { readActionResult } from './action-result.mjs';
import { fetchMessageList, fetchMessageDetail, snapshotMessageIds, addressedTo } from './mail-poll.mjs';

const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
const SUPABASE_URL = process.env.SUPABASE_URL;
const ANON = process.env.PUBLIC_SUPABASE_ANON_KEY;
const MAIL = process.env.MAILPIT_URL || 'http://127.0.0.1:54324';
const direct = process.argv.includes('--direct');
const EMAIL = direct
	? process.env.PROBE_DIRECT_EMAIL || 'client@verify.test'
	: process.env.PROBE_APP_EMAIL || 'studio@verify.test';

// Baseline first — a failed snapshot prevents the OTP request.
let before;
try {
	before = await snapshotMessageIds(MAIL, EMAIL);
} catch (e) {
	console.log(`probe aborted before any OTP request: mailbox baseline failed [${e.stage}/${e.kind}] ${e.message}`);
	process.exit(3);
}

async function pollCorrelated(label) {
	const failures = { transport: 0, http: 0, schema: 0 };
	for (let i = 0; i < 30; i++) {
		let msgs = null;
		try {
			msgs = await fetchMessageList(MAIL);
		} catch (e) {
			failures[e.kind] = (failures[e.kind] || 0) + 1;
		}
		if (msgs) {
			const mine = msgs.filter((m) => addressedTo(m, EMAIL));
			const fresh = mine.find((m) => !before.has(m.ID));
			if (fresh) {
				let full;
				try {
					full = await fetchMessageDetail(MAIL, fresh.ID);
				} catch (e) {
					// The correlated message WAS observed; its content
					// could not be. Report a partial observation: code
					// presence unknown, with the classified reason
					// (stage/kind — never content or values). The
					// required detail observation cannot be completed,
					// so this is an execution failure (exit 3), not a
					// completed observation.
					console.log(
						`${label}: correlated message observed (id ${fresh.ID}); content observation partial; ` +
							`6-digit code presence unknown; detail fetch failed [${e.stage}/${e.kind}]: ${e.message}`
					);
					return false;
				}
				const codePresent = /\b\d{6}\b/.test(`${full.Text || ''} ${full.HTML || ''}`);
				console.log(
					`${label}: correlated message id ${fresh.ID}; subject present: ${!!fresh.Subject}; ` +
						`6-digit code present: ${codePresent}; ` +
						`messages for this identity before/after: ${before.size}/${mine.length}`
				);
				return true;
			}
		}
		await new Promise((r) => setTimeout(r, 2000));
	}
	const failTotal = failures.transport + failures.http + failures.schema;
	if (failTotal === 30) {
		console.log(
			`${label}: EXECUTION failure — mailpit list failed 30/30 (transport ${failures.transport}, http ${failures.http}, schema ${failures.schema})`
		);
		return false;
	}
	console.log(
		`${label}: no correlated message observed in the window; messages for this identity before: ${before.size}; ` +
			`list failures transport/http/schema: ${failures.transport}/${failures.http}/${failures.schema}`
	);
	return true;
}

let observed;
if (direct) {
	if (!SUPABASE_URL || !ANON) {
		console.error('SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY are required for --direct');
		process.exit(2);
	}
	let res;
	try {
		res = await fetch(`${SUPABASE_URL}/auth/v1/otp`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${ANON}` },
			body: JSON.stringify({ email: EMAIL, should_create_user: false })
		});
	} catch (e) {
		console.log(`direct probe (${EMAIL}): EXECUTION failure — OTP request failed (transport): ${e.message}`);
		process.exit(3);
	}
	let code = null;
	if (res.status >= 400) {
		const body = await res.json().catch(() => null);
		code = body?.error_code || body?.code || 'unknown';
	}
	console.log(`direct probe (${EMAIL}): GoTrue OTP request HTTP ${res.status}${code ? `; error_code ${code}` : ''}`);
	observed = await pollCorrelated('direct probe');
} else {
	let res;
	try {
		res = await fetch(`${APP}/login?/login`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				Accept: 'application/json',
				Origin: APP
			},
			body: new URLSearchParams({ email: EMAIL }).toString()
		});
	} catch (e) {
		console.log(`app probe (${EMAIL}): EXECUTION failure — login request failed (transport): ${e.message}`);
		process.exit(3);
	}
	try {
		const r = await readActionResult(res, 'app probe login action');
		console.log(
			`app probe (${EMAIL}): HTTP ${res.status}; envelope type ${r.type}` +
				(r.type === 'failure' ? `; app error: ${String(r.data?.error || 'none').slice(0, 200)}` : '')
		);
	} catch (e) {
		console.log(`app probe (${EMAIL}): HTTP ${res.status}; ${e.message}`);
	}
	observed = await pollCorrelated('app probe');
}
process.exit(observed ? 0 : 3);
