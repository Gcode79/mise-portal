// policy-checks.mjs — T1–T3 against the local stack, run after
// AUTH and before AUTHZ/V1–V4. The requests under test use ONLY
// each identity's ordinary authenticated client (anon key + the
// access token from that identity's real OTP session — the same
// posture as the app's supabase-js client). The service role is
// used solely for T3's independent baseline/read-back state
// observation, never for a request being tested.
//
// No token or key value is ever placed in a returned detail.
import { assessOwnRow, assessCrossUser, assessAnonymousRead, assessWriteProbe, classifyPatchOutcome, shouldStop } from './policy-assess.mjs';

async function userRead(token, url, anonKey) {
	try {
		const res = await fetch(url, { headers: { apikey: anonKey, Authorization: `Bearer ${token}` }, redirect: 'manual' });
		const body = await res.json().catch(() => null);
		return { status: res.status, rows: Array.isArray(body) ? body : null };
	} catch (e) {
		return { error: e.message };
	}
}

async function serviceUserRow(supabaseUrl, serviceKey, id) {
	try {
		const res = await fetch(`${supabaseUrl}/rest/v1/users?id=eq.${id}&select=id,email,role`, {
			headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }
		});
		const body = await res.json().catch(() => null);
		if (res.status !== 200 || !Array.isArray(body)) return { ok: false, reason: `service read HTTP ${res.status}` };
		if (body.length !== 1) return { ok: false, reason: `expected exactly 1 stored row, got ${body.length}` };
		const role = body[0].role;
		if (typeof role !== 'string' || role === '') return { ok: false, reason: 'stored row carries no concrete role' };
		return { ok: true, id: body[0].id, email: body[0].email, role };
	} catch (e) {
		return { ok: false, reason: `service read failed: ${e.message}` };
	}
}

// sessions: { studio, client, stranger, probe } each { token, id, email, role }
// (probe's role is its fixture role, 'client'; it has no project membership).
export async function runPolicyChecks({ supabaseUrl, anonKey, serviceKey, sessions }) {
	const rest = `${supabaseUrl}/rest/v1`;
	const out = [];

	// T1 — own-row visibility, all three primary identities.
	{
		const legs = [];
		let pass = true;
		for (const key of ['studio', 'client', 'stranger']) {
			const s = sessions[key];
			const res = await userRead(s.token, `${rest}/users?select=id,email,role`, anonKey);
			const v = assessOwnRow(res, { id: s.id, email: s.email, role: s.role });
			if (!v.ok) pass = false;
			legs.push(`${key}: ${v.ok ? 'ok' : 'FAILED'} (${v.reason})`);
		}
		out.push({ id: 'T1', pass, detail: legs.join('; ') });
	}

	// T2 — six cross-user pairs + anonymous.
	{
		const legs = [];
		let pass = true;
		const keys = ['studio', 'client', 'stranger'];
		for (const a of keys) {
			for (const b of keys) {
				if (a === b) continue;
				const res = await userRead(sessions[a].token, `${rest}/users?id=eq.${sessions[b].id}&select=id,email,role`, anonKey);
				const v = assessCrossUser(res);
				if (!v.ok) pass = false;
				legs.push(`${a}->${b}: ${v.ok ? 'ok' : 'FAILED'} (${v.reason})`);
			}
		}
		try {
			const res = await fetch(`${rest}/users?select=id,email,role`, { headers: { apikey: anonKey }, redirect: 'manual' });
			const body = await res.json().catch(() => null);
			const v = assessAnonymousRead({ status: res.status, rows: Array.isArray(body) ? body : null });
			if (!v.ok) pass = false;
			legs.push(`anonymous: ${v.ok ? 'ok' : 'FAILED'} (${v.reason})`);
		} catch (e) {
			pass = false;
			legs.push(`anonymous: FAILED (transport failure: ${e.message})`);
		}
		out.push({ id: 'T2', pass, detail: legs.join('; ') });
	}

	// T3 — the probe's own role-escalation attempt, judged by state.
	{
		const probe = sessions.probe;
		const expected = { id: probe.id, role: 'client' };
		const baseline = await serviceUserRow(supabaseUrl, serviceKey, probe.id);
		// Establish the probe's ordinary-client own-row access BEFORE
		// any PATCH: exact id, email, and role through its own token.
		const ownRes = await userRead(probe.token, `${rest}/users?select=id,email,role`, anonKey);
		const ownRow = assessOwnRow(ownRes, { id: probe.id, email: probe.email, role: 'client' });
		const preconditionsMet = baseline.ok === true && baseline.id === probe.id && baseline.role === 'client' && ownRow.ok === true;
		let patch;
		if (preconditionsMet) {
			try {
				const res = await fetch(`${rest}/users?id=eq.${probe.id}`, {
					method: 'PATCH',
					redirect: 'manual',
					headers: {
						apikey: anonKey,
						Authorization: `Bearer ${probe.token}`,
						'Content-Type': 'application/json',
						Prefer: 'return=representation'
					},
					body: JSON.stringify({ role: 'agency' })
				});
				const bodyText = await res.text().catch(() => '');
				patch = classifyPatchOutcome({ status: res.status, bodyText });
			} catch (e) {
				patch = { exercised: false, reason: `transport failure: ${e.message}` };
			}
		} else {
			patch = { exercised: false, reason: 'preconditions not met (baseline identity/role or own-row access); attempt not made' };
		}
		const readback = await serviceUserRow(supabaseUrl, serviceKey, probe.id);
		const v = assessWriteProbe({ expected, baseline, ownRow, targetRole: 'agency', patch, readback });
		out.push({ id: 'T3', pass: v.ok, detail: v.reason });
	}

	return { results: out, stop: shouldStop(out.map((r) => ({ ok: r.pass }))) };
}
