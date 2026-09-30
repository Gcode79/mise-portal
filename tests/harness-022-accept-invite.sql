-- 022 TEST HARNESS — accept_project_invite (atomic invite acceptance)
--
-- READ THIS BEFORE RUNNING:
--   1. Run against a SCRATCH database (local PostgreSQL), NOT production.
--      It builds a minimal schema, applies migrations/022, runs the tests,
--      and rolls everything back.
--   2. Run as a superuser (needs CREATE EXTENSION pgcrypto). From the repo
--      root: su postgres -c "psql -d mise_scratch -f tests/harness-022-accept-invite.sql"
--      (the \i below resolves relative to the psql working directory).
--   3. The script wraps EVERYTHING in one transaction and ends with
--      ROLLBACK. No fixture or test data persists. Do NOT change the final
--      ROLLBACK to COMMIT.
--   4. True multi-session concurrency is covered separately by
--      tests/invite-rpc-concurrent.py (10 threads, real parallel calls).
--
-- What it proves:
--   T1  happy path: (true,false), uses 0->1, member row with email
--   T2  duplicate acceptance: (false,true), uses unchanged
--   T3  pin miss (stale claimed_uses): raises invite_not_usable AND the
--       member row inserted first in the transaction is ROLLED BACK
--       (the crash-safety property: no orphan member, no burned use)
--   T4  expired invite: raises, no member row, uses unchanged
--   T5  revoked invite: raises, no member row, uses unchanged
--   T6  at capacity: raises, no member row, uses unchanged
--   T7  pre-existing member: (false,true) idempotent, uses unchanged
--   T8  second distinct user joins: (true,false), uses increments
--
-- Any failed assertion raises EXCEPTION, which rolls the whole script
-- back. Success ends with "ALL 022 HARNESS TESTS PASSED" in the notices.

begin;

create extension if not exists pgcrypto;
-- The migration grants EXECUTE to service_role (Supabase convention).
-- Idempotent: an earlier harness run may have left the role behind.
do $$
begin
	if not exists (select 1 from pg_roles where rolname = 'service_role') then
		create role service_role nologin;
	end if;
end;
$$;

-- Minimal schema: only what the 022 function touches.
create table projects (id uuid primary key, agency_id uuid);
create table users (id uuid primary key);
create table project_invites (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references projects (id) on delete cascade,
	token_hash text not null unique,
	expires_at timestamptz not null,
	revoked_at timestamptz,
	max_uses integer not null default 5,
	uses integer not null default 0,
	created_by uuid references users (id) on delete set null,
	created_at timestamptz not null default now()
);
create table project_members (
	project_id uuid not null references projects (id) on delete cascade,
	user_id uuid not null references users (id) on delete cascade,
	email text,
	joined_at timestamptz not null default now(),
	primary key (project_id, user_id)
);

\i migrations/022_accept_project_invite.sql

do $$
declare
	v_project uuid := gen_random_uuid();
	v_agency uuid := gen_random_uuid();
	v_inv uuid;
	v_u1 uuid := gen_random_uuid();
	v_u2 uuid := gen_random_uuid();
	v_u3 uuid := gen_random_uuid();
	v_u4 uuid := gen_random_uuid();
	v_joined boolean;
	v_already boolean;
	v_uses integer;
	v_members integer;
	v_email text;
begin
	insert into projects (id, agency_id) values (v_project, v_agency);
	insert into users (id) values (v_u1), (v_u2), (v_u3), (v_u4);

	insert into project_invites (project_id, token_hash, expires_at, max_uses, uses)
	values (v_project, 'hash-live', now() + interval '7 days', 5, 0)
	returning id into v_inv;

	-- T1: happy path.
	select joined, already_member into v_joined, v_already
	  from accept_project_invite(v_inv, v_project, v_u1, 'u1@example.com', 0);
	if not v_joined or v_already then
		raise exception 'T1 FAILED: expected (true,false), got (%,%)', v_joined, v_already;
	end if;
	select uses into v_uses from project_invites where id = v_inv;
	if v_uses <> 1 then raise exception 'T1 FAILED: uses=% (expected 1)', v_uses; end if;
	select email into v_email from project_members where project_id = v_project and user_id = v_u1;
	if v_email <> 'u1@example.com' then raise exception 'T1 FAILED: member email not stored'; end if;
	raise notice 'T1 ok: happy path joins, burns one use, stores email';

	-- T2: duplicate acceptance by the same user is a no-op.
	select joined, already_member into v_joined, v_already
	  from accept_project_invite(v_inv, v_project, v_u1, 'u1@example.com', 1);
	if v_joined or not v_already then
		raise exception 'T2 FAILED: expected (false,true), got (%,%)', v_joined, v_already;
	end if;
	select uses into v_uses from project_invites where id = v_inv;
	if v_uses <> 1 then raise exception 'T2 FAILED: uses moved to % on duplicate', v_uses; end if;
	raise notice 'T2 ok: duplicate acceptance burns nothing';

	-- T3: stale pin — the claim fails AFTER the member insert ran. Both
	-- must roll back: no orphan member row, uses unchanged.
	begin
		perform * from accept_project_invite(v_inv, v_project, v_u2, 'u2@example.com', 999);
		raise exception 'T3 FAILED: stale pin did not raise';
	exception when others then
		if sqlerrm <> 'invite_not_usable' then
			raise exception 'T3 FAILED: wrong error: %', sqlerrm;
		end if;
	end;
	select count(*) into v_members from project_members where project_id = v_project and user_id = v_u2;
	if v_members <> 0 then raise exception 'T3 FAILED: orphan member row survived the failed claim'; end if;
	select uses into v_uses from project_invites where id = v_inv;
	if v_uses <> 1 then raise exception 'T3 FAILED: uses moved to % on failed claim', v_uses; end if;
	raise notice 'T3 ok: failed claim rolls back the member insert (crash-safe)';

	-- T4: expired invite.
	update project_invites set expires_at = now() - interval '1 hour' where id = v_inv;
	begin
		perform * from accept_project_invite(v_inv, v_project, v_u3, 'u3@example.com', 1);
		raise exception 'T4 FAILED: expired invite did not raise';
	exception when others then
		if sqlerrm <> 'invite_not_usable' then
			raise exception 'T4 FAILED: wrong error: %', sqlerrm;
		end if;
	end;
	select count(*) into v_members from project_members where project_id = v_project and user_id = v_u3;
	if v_members <> 0 then raise exception 'T4 FAILED: member row on expired invite'; end if;
	update project_invites set expires_at = now() + interval '7 days' where id = v_inv;
	raise notice 'T4 ok: expired invite rejected, nothing written';

	-- T5: revoked invite.
	update project_invites set revoked_at = now() where id = v_inv;
	begin
		perform * from accept_project_invite(v_inv, v_project, v_u3, 'u3@example.com', 1);
		raise exception 'T5 FAILED: revoked invite did not raise';
	exception when others then
		if sqlerrm <> 'invite_not_usable' then
			raise exception 'T5 FAILED: wrong error: %', sqlerrm;
		end if;
	end;
	select count(*) into v_members from project_members where project_id = v_project and user_id = v_u3;
	if v_members <> 0 then raise exception 'T5 FAILED: member row on revoked invite'; end if;
	update project_invites set revoked_at = null where id = v_inv;
	raise notice 'T5 ok: revoked invite rejected, nothing written';

	-- T6: at capacity.
	update project_invites set uses = 5 where id = v_inv;
	begin
		perform * from accept_project_invite(v_inv, v_project, v_u3, 'u3@example.com', 5);
		raise exception 'T6 FAILED: full invite did not raise';
	exception when others then
		if sqlerrm <> 'invite_not_usable' then
			raise exception 'T6 FAILED: wrong error: %', sqlerrm;
		end if;
	end;
	select count(*) into v_members from project_members where project_id = v_project and user_id = v_u3;
	if v_members <> 0 then raise exception 'T6 FAILED: member row on full invite'; end if;
	update project_invites set uses = 1 where id = v_inv;
	raise notice 'T6 ok: full invite rejected, nothing written';

	-- T7: pre-existing member (inserted out-of-band) is idempotent.
	insert into project_members (project_id, user_id, email) values (v_project, v_u4, 'u4@example.com');
	select joined, already_member into v_joined, v_already
	  from accept_project_invite(v_inv, v_project, v_u4, 'u4@example.com', 1);
	if v_joined or not v_already then
		raise exception 'T7 FAILED: expected (false,true), got (%,%)', v_joined, v_already;
	end if;
	select uses into v_uses from project_invites where id = v_inv;
	if v_uses <> 1 then raise exception 'T7 FAILED: uses moved to % for existing member', v_uses; end if;
	raise notice 'T7 ok: existing member is a no-op';

	-- T8: a second distinct user joins normally.
	select joined, already_member into v_joined, v_already
	  from accept_project_invite(v_inv, v_project, v_u3, 'u3@example.com', 1);
	if not v_joined or v_already then
		raise exception 'T8 FAILED: expected (true,false), got (%,%)', v_joined, v_already;
	end if;
	select uses into v_uses from project_invites where id = v_inv;
	if v_uses <> 2 then raise exception 'T8 FAILED: uses=% (expected 2)', v_uses; end if;
	raise notice 'T8 ok: second user joins, uses increments';

	raise notice 'ALL 022 HARNESS TESTS PASSED';
end;
$$;

rollback;
