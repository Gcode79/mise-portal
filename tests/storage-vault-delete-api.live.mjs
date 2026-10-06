// tests/storage-vault-delete-api.live.mjs
//
// LIVE API-level regression test - vault DELETE write policy (migration 040).
//
// WHY THIS EXISTS
// tests/storage_vault_rls.sql covers the SELECT path behaviourally (038) and
// the INSERT path behaviourally (040). It cannot cover DELETE, for two reasons:
//   1. A denied DELETE is a USING filter, not a check, so it raises nothing.
//      "DELETE 0" is indistinguishable from "no such row" unless the row is
//      known to exist first.
//   2. storage.objects carries a BEFORE DELETE ... FOR EACH STATEMENT trigger
//      (protect_objects_delete -> storage.protect_delete) that raises 42501
//      for every role, including the table owner.
// Together those make a SQL-based DELETE test either unrunnable or a false
// green. This file therefore drives the real Supabase Storage API with real
// user JWTs, and is the only place the DELETE policy is proved behaviourally.
//
// Not a pure unit test - unlike every other file in tests/, this one performs
// network I/O against the live project. It skips itself unless credentials are
// present, so `npm test` stays green on a machine without them.
//
// RUN
//   npm run test:live
//   (or: node --env-file=.env.local --test tests/storage-vault-delete-api.live.mjs)
//
// REQUIRED ENV (see .env.local - gitignored, never committed)
//   SUPABASE_ANON_KEY           publishable key
//   SUPABASE_SERVICE_ROLE_KEY    needed for fixtures + survival checks, because
//                                RLS hides the object from every user JWT
//   QA_CLIENT_EMAIL / _PASSWORD  or QA_CLIENT_JWT
//   QA_AGENCY_EMAIL / _PASSWORD  or QA_AGENCY_JWT
//   The env emails are the source of truth. The suite resolves each one in
//   public.users (case-insensitive) and asserts its role, so a typo or a
//   mis-pointed credential fails loudly instead of testing the wrong identity.
//
// TOUCHES ONLY
//   project 00000000-0000-0000-0000-000000000006 and one object beneath it.
//   No real user, project, or file is read or written.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const PROJECT_ID = '00000000-0000-0000-0000-000000000006';
const BUCKET = 'workspace_files';
const OBJ_PATH = `${PROJECT_ID}/trashed-vault-delete-test.txt`;
const FILE_BODY = 'vault delete regression probe\n';

const URL = process.env.SUPABASE_URL ?? 'https://zhfpvkiqumzemknpfitp.supabase.co';
const ANON = process.env.SUPABASE_ANON_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY;
const ADMIN_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function creds(prefix) {
	const email = process.env[`QA_${prefix}_EMAIL`];
	const password = process.env[`QA_${prefix}_PASSWORD`];
	const jwt = process.env[`QA_${prefix}_JWT`];
	return { email, password, jwt };
}

const CLIENT = creds('CLIENT');
const AGENCY = creds('AGENCY');

const MISSING = [
	['SUPABASE_ANON_KEY', ANON],
	['SUPABASE_SERVICE_ROLE_KEY', ADMIN_KEY],
	['QA_CLIENT_EMAIL', CLIENT.email],
	['QA_CLIENT_PASSWORD or QA_CLIENT_JWT', CLIENT.password ?? CLIENT.jwt],
	['QA_AGENCY_EMAIL', AGENCY.email],
	['QA_AGENCY_PASSWORD or QA_AGENCY_JWT', AGENCY.password ?? AGENCY.jwt]
]
	.filter(([, v]) => !v)
	.map(([k]) => k);

const SKIP_REASON =
	MISSING.length > 0 ? `live storage test skipped - missing env: ${MISSING.join(', ')}` : false;

/** service_role client: bypasses RLS, for fixtures and survival checks. */
let admin;
/** anon-key clients, each carrying one QA user's own JWT. */
let client, agency;

function clientFor({ email, password, jwt }) {
	const c = createClient(URL, ANON, {
		auth: { persistSession: false, autoRefreshToken: false },
		...(jwt ? { global: { headers: { Authorization: `Bearer ${jwt}` } } } : {})
	});
	if (!password) return Promise.resolve(c);
	return c.auth.signInWithPassword({ email, password }).then(({ error }) => {
		if (error) throw new Error(`sign-in failed: ${error.message}`);
		return c;
	});
}

/**
 * Row-level truth about the object.
 *
 * storage.objects is NOT reachable through PostgREST in this project:
 * .from('storage.objects') returns PGRST205 and .schema('storage').from('objects')
 * returns PGRST106, because the storage schema is not exposed to the API. The
 * Storage API is therefore the only interface available from this file -- and
 * list() does return is_delete_marker, so the soft-delete assertion below stays
 * evaluable rather than being weakened.
 *
 * Uses the service_role client, which bypasses RLS. No user JWT could see this
 * object at all: workspace_files_select denies trashed vault files to everyone,
 * agency included, so there is no user-side way to check whether it survived.
 */
async function objectRows() {
	const { data, error } = await admin.storage.from(BUCKET).list(PROJECT_ID);
	assert.equal(error, null, `storage list failed: ${error?.message}`);
	const leaf = OBJ_PATH.slice(PROJECT_ID.length + 1);
	return (data ?? []).filter((o) => o.name === OBJ_PATH || o.name === leaf);
}

/**
 * Resolve a QA account by email and assert its role.
 *
 * Selecting by email rather than "oldest by created_at" is deliberate: oldest
 * is only a proxy for "a known QA account", and it is a bad one -- it silently
 * binds the suite to whichever account happens to be first, which is how the
 * founder's own +misepreview alias got selected instead of the intended QA
 * client. The env emails are authoritative; the role check preserves the
 * fail-loudly intent of the original guard.
 */
async function qaUser(email, expectedRole) {
	const { data, error } = await admin
		.from('users')
		.select('id, email, role')
		.ilike('email', email)
		.limit(1);
	assert.equal(error, null, `could not resolve QA account ${email}: ${error?.message}`);
	assert.ok(data?.length, `no public.users row with email ${email}`);
	const u = data[0];
	assert.equal(u.role, expectedRole, `public.users row ${email} has role=${u.role}, expected ${expectedRole}`);
	return u;
}

describe('vault DELETE policy via Storage API (migration 040)', { skip: SKIP_REASON }, () => {
	before(async () => {
		admin = createClient(URL, ADMIN_KEY, { auth: { persistSession: false } });

		// Clear residue from a previous aborted run. The object goes first and
		// only via the Storage API: protect_objects_delete blocks SQL deletes.
		try {
			await admin.storage.from(BUCKET).remove([OBJ_PATH]);
		} catch {
			/* nothing to remove */
		}
		await admin.from('project_files').delete().eq('project_id', PROJECT_ID);
		await admin.from('projects').delete().eq('id', PROJECT_ID);

		// Resolve the two QA identities from the env emails, asserting roles.
		// Fails loudly rather than silently testing the wrong identity.
		const a = await qaUser(AGENCY.email, 'agency');
		const c = await qaUser(CLIENT.email, 'client');

		await admin.from('projects').insert({
			id: PROJECT_ID,
			agency_id: a.id,
			client_id: c.id,
			client_suspended: false,
			project_name: 'Vault Delete API Test',
			status: 'active'
		});

		// Trashed vault file: released, then trashed. This is the row whose
		// pf.deleted_at IS NULL filter used to hide it from the policy, which
		// is what let the client leg overwrite or wipe it.
		const now = new Date().toISOString();
		await admin.from('project_files').insert({
			project_id: PROJECT_ID,
			file_name: 'trashed-vault-delete-test.txt',
			file_path: OBJ_PATH,
			file_size: FILE_BODY.length,
			is_vault: true,
			released_at: now,
			deleted_at: now
		});

		client = await clientFor(CLIENT);
		agency = await clientFor(AGENCY);

		// Real bytes at that path, uploaded by the studio.
		// workspace_files_insert permits this via storage_is_studio_or_admin.
		const { error: upErr } = await agency.storage
			.from(BUCKET)
			.upload(OBJ_PATH, new Blob([FILE_BODY], { type: 'text/plain' }), { upsert: false });
		assert.equal(upErr, null, `agency upload must succeed: ${upErr?.message}`);
		assert.equal((await objectRows()).length, 1, 'fixture object must exist before DELETE tests');
	});

	after(async () => {
		try {
			await admin.storage.from(BUCKET).remove([OBJ_PATH]);
		} catch {
			/* surfaced by the leak assertion below */
		}
		await admin.from('project_files').delete().eq('project_id', PROJECT_ID);
		await admin.from('projects').delete().eq('id', PROJECT_ID);

		assert.equal((await objectRows()).length, 0, 'cleanup must leave no storage.objects row behind');

		const { data: pf } = await admin.from('project_files').select('id').eq('project_id', PROJECT_ID);
		assert.equal(pf?.length ?? 0, 0, 'cleanup must leave no project_files rows behind');

		const { data: p } = await admin.from('projects').select('id').eq('id', PROJECT_ID);
		assert.equal(p?.length ?? 0, 0, 'cleanup must leave no project row behind');
	});

	it('client CANNOT delete a trashed vault object (040 write policy)', async () => {
		const { error, data } = await client.storage.from(BUCKET).remove([OBJ_PATH]);

		// DO NOT assert on `error` here. The Storage API does not raise for an
		// RLS-filtered delete: it returns error: null with data: [], which is
		// indistinguishable from success unless you check post-state. Measured
		// against this project - an allowed delete returns the full object
		// record in `data`; a blocked one returns an empty array and no error.
		// The assertion that actually proves the denial is rows.length === 1
		// below, i.e. the object is still there afterwards.
		console.log(
			`      client DELETE -> error=${error ? `${error.status ?? '?'} ${error.message}` : 'null'} data=${JSON.stringify(data)}`
		);

		const rows = await objectRows();
		assert.equal(rows.length, 1, 'trashed vault object must still exist after the client DELETE attempt');
		assert.equal(rows[0].is_delete_marker, false, 'object must not have been marked deleted');
	});

	it('agency CAN delete a trashed vault object (studio bypass intact)', async () => {
		const { error } = await agency.storage.from(BUCKET).remove([OBJ_PATH]);
		assert.equal(
			error,
			null,
			`agency DELETE must succeed; if this trips protect_objects_delete then the API delete path is blocked too - report it, do not relax the assertion: ${error?.message}`
		);

		const rows = await objectRows();
		// Deliberately strict on the first run. If the API turns out to
		// soft-delete via is_delete_marker instead of removing the row, this
		// assertion is what will surface it - report the finding, do not
		// pre-weaken it to a bare "no error" check.
		assert.equal(rows.length, 0, 'object must be gone after the agency DELETE');
	});
});
