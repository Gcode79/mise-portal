-- tests/storage_vault_rls.sql
--
-- Regression tests for migration 036 (vault lock enforcement).
--
-- Run AFTER applying 036, BEFORE considering the migration complete.
-- All tests must pass. Any failure means the migration is not safe.
--
-- These tests use set_config to mock auth context. They do NOT require
-- real user tokens. Run as a superuser or service_role.
--
-- Test matrix:
--   T1: Locked vault file → client denied, studio allowed
--   T2: Released vault file → client allowed, studio allowed
--   T3: Soft-deleted file → client denied; owning studio ALLOWED since 041
--   T4: Suspended project → client denied even for released files
--   T5: Non-vault file → project access only (unchanged behavior)
--   T6: No project_files row → project access only (legacy fallback)

-- ---------------------------------------------------------------------------
-- Setup: create test fixtures
-- ---------------------------------------------------------------------------
do $$
declare
  v_agency_id uuid := '00000000-0000-0000-0000-000000000001';
  v_client_id uuid := '00000000-0000-0000-0000-000000000002';
  v_project_id uuid := '00000000-0000-0000-0000-000000000003';
  v_suspended_project_id uuid := '00000000-0000-0000-0000-000000000004';
begin
  -- Clean up any prior test runs
  delete from public.project_files where project_id in (v_project_id, v_suspended_project_id);
  delete from public.projects where id in (v_project_id, v_suspended_project_id);

  -- Use EXISTING QA accounts rather than synthetic rows.
  -- public.users.id has a foreign key to auth.users(id), so a synthetic
  -- public.users row cannot be created without also minting an auth
  -- identity. The helpers under test (storage_is_studio_or_admin,
  -- storage_project_access, storage_vault_file_readable) only ever READ
  -- public.users for role/ownership, so borrowing real QA accounts is
  -- sufficient and leaves no fixture rows behind in users.
  select id into v_agency_id
  from public.users
  where role = 'agency'
  order by created_at asc
  limit 1;

  select id into v_client_id
  from public.users
  where role = 'client'
  order by created_at asc
  limit 1;

  if v_agency_id is null or v_agency_id = '00000000-0000-0000-0000-000000000001' then
    raise exception 'No public.users row with role=''agency'' found. Create a QA agency account before running this suite.';
  end if;

  if v_client_id is null or v_client_id = '00000000-0000-0000-0000-000000000002' then
    raise exception 'No public.users row with role=''client'' found. Create a QA client account before running this suite.';
  end if;

  -- Normal project: agency owns, client linked
  insert into public.projects (id, agency_id, client_id, client_suspended, project_name, status)
  values (v_project_id, v_agency_id, v_client_id, false, 'Test Project', 'active');

  -- Suspended project
  insert into public.projects (id, agency_id, client_id, client_suspended, project_name, status)
  values (v_suspended_project_id, v_agency_id, v_client_id, true, 'Suspended Test Project', 'active');

  -- Test files (file_path = storage object key).
  -- project_files requires exactly three columns with no default:
  -- file_name, file_size and file_path. file_size is a dummy value —
  -- the helpers under test never read it. file_name mirrors the basename.
  insert into public.project_files
    (project_id, file_name, file_path, file_size, is_vault, released_at, deleted_at)
  values
    -- T1: locked vault file
    (v_project_id, 'locked-file.pdf', '00000000-0000-0000-0000-000000000003/locked-file.pdf', 1024, true, null, null),
    -- T2: released vault file
    (v_project_id, 'released-file.pdf', '00000000-0000-0000-0000-000000000003/released-file.pdf', 1024, true, now(), null),
    -- T3: soft-deleted (was released, now trashed)
    (v_project_id, 'trashed-file.pdf', '00000000-0000-0000-0000-000000000003/trashed-file.pdf', 1024, true, now(), now()),
    -- T3b: soft-deleted + NEVER released (unpaid invoice, then trashed) — critical case
    (v_project_id, 'trashed-locked-file.pdf', '00000000-0000-0000-0000-000000000003/trashed-locked-file.pdf', 1024, true, null, now()),
    -- T5: non-vault file
    (v_project_id, 'regular-doc.pdf', '00000000-0000-0000-0000-000000000003/regular-doc.pdf', 1024, false, null, null),
    -- T4: released file in suspended project
    (v_suspended_project_id, 'suspended-released.pdf', '00000000-0000-0000-0000-000000000004/suspended-released.pdf', 1024, true, now(), null);
end $$;

-- ---------------------------------------------------------------------------
-- Helper: set auth context for the first QA account holding the given role.
--
-- Resolves the user id from public.users at call time, because the setup
-- block no longer creates synthetic users (see above). Passing a role
-- instead of a hardcoded uuid keeps the call sites honest: they can never
-- silently mock a user that does not exist.
-- ---------------------------------------------------------------------------
create or replace function test_set_auth(p_role user_role, p_email text default null)
returns void language plpgsql as $$
declare
  v_id uuid;
begin
  select id into v_id
  from public.users
  where role = p_role
  order by created_at asc
  limit 1;

  if v_id is null then
    raise exception 'No public.users row with role=% found', p_role;
  end if;

  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_id::text,
    'email', p_email,
    'role', 'authenticated'
  )::text, true);
end $$;

-- ---------------------------------------------------------------------------
-- T1: Locked vault file
-- ---------------------------------------------------------------------------
do $$
declare
  v_result boolean;
begin
  -- As client: should be FALSE (denied)
  perform test_set_auth('client', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/locked-file.pdf') into v_result;
  if v_result then
    raise exception 'T1 FAILED: client can read locked vault file';
  else
    raise notice 'T1 PASSED: client denied locked vault file';
  end if;

  -- As studio: should be TRUE (allowed)
  perform test_set_auth('agency', 'studio@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/locked-file.pdf') into v_result;
  if not v_result then
    raise exception 'T1 FAILED: studio cannot read locked vault file';
  else
    raise notice 'T1 PASSED: studio allowed locked vault file';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- T2: Released vault file
-- ---------------------------------------------------------------------------
do $$
declare
  v_result boolean;
begin
  perform test_set_auth('client', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/released-file.pdf') into v_result;
  if not v_result then
    raise exception 'T2 FAILED: client cannot read released vault file';
  else
    raise notice 'T2 PASSED: client allowed released vault file';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- T3: Soft-deleted file (GAP 1)
-- ---------------------------------------------------------------------------
do $$
declare
  v_result boolean;
begin
  -- Client: denied
  perform test_set_auth('client', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/trashed-file.pdf') into v_result;
  if v_result then
    raise exception 'T3 FAILED: client can read trashed file';
  else
    raise notice 'T3 PASSED: client denied trashed file';
  end if;

  -- Studio via RLS: ALLOWED since migration 041. The owning studio must be
  -- able to resolve a trashed vault file, otherwise the Storage API cannot
  -- delete it (it looks the row up under the SELECT policy first).
  perform test_set_auth('agency', 'studio@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/trashed-file.pdf') into v_result;
  if not v_result then
    raise exception 'T3 FAILED: studio cannot read trashed file via RLS (041 regression)';
  else
    raise notice 'T3 PASSED: studio allowed trashed file via RLS (migration 041)';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- T3b: Soft-deleted + NEVER released (GAP 1 critical case)
-- A vault file with unpaid invoice that was trashed must never be readable by
-- the CLIENT. This is the inversion bug: deleted_at was ANDed inside the
-- blocker, so trashed+locked files were readable to the client.
-- Migration 041 widened this to the owning studio only -- required so the
-- Storage API can resolve and delete the object. Clients stay denied.
-- ---------------------------------------------------------------------------
do $$
declare
  v_result boolean;
begin
  -- Client: denied (critical — unpaid invoice + trashed = still locked)
  perform test_set_auth('client', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/trashed-locked-file.pdf') into v_result;
  if v_result then
    raise exception 'T3b FAILED: client can read trashed+unreleased file (vault promise inverted!)';
  else
    raise notice 'T3b PASSED: client denied trashed+unreleased file';
  end if;

  -- Studio via RLS: ALLOWED since migration 041, same reasoning as T3-leg.
  -- The client half above is the one that must never change -- an unpaid
  -- invoice plus trash still means the client cannot read the vault file.
  perform test_set_auth('agency', 'studio@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/trashed-locked-file.pdf') into v_result;
  if not v_result then
    raise exception 'T3b FAILED: studio cannot read trashed+unreleased file via RLS (041 regression)';
  else
    raise notice 'T3b PASSED: studio allowed trashed+unreleased file via RLS (migration 041)';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- T4: Suspended project (GAP 2)
-- ---------------------------------------------------------------------------
do $$
declare
  v_result boolean;
begin
  -- Client: denied even for released file
  perform test_set_auth('client', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000004/suspended-released.pdf') into v_result;
  if v_result then
    raise exception 'T4 FAILED: client can read file in suspended project';
  else
    raise notice 'T4 PASSED: client denied in suspended project';
  end if;

  -- Studio: allowed (suspension only affects client leg)
  perform test_set_auth('agency', 'studio@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000004/suspended-released.pdf') into v_result;
  if not v_result then
    raise exception 'T4 FAILED: studio denied in suspended project';
  else
    raise notice 'T4 PASSED: studio allowed in suspended project';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- T5: Non-vault file (unchanged behavior)
-- ---------------------------------------------------------------------------
do $$
declare
  v_result boolean;
begin
  perform test_set_auth('client', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/regular-doc.pdf') into v_result;
  if not v_result then
    raise exception 'T5 FAILED: client cannot read non-vault file';
  else
    raise notice 'T5 PASSED: client allowed non-vault file';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- T6: No project_files row (legacy fallback)
-- ---------------------------------------------------------------------------
do $$
declare
  v_result boolean;
begin
  perform test_set_auth('client', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/no-row-file.pdf') into v_result;
  if not v_result then
    raise exception 'T6 FAILED: legacy file without row denied';
  else
    raise notice 'T6 PASSED: legacy file falls back to project-access';
  end if;
end $$;

-- ===========================================================================
-- WRITE-PATH REGRESSION TESTS (migration 040)
-- ===========================================================================
--   W1: client INSERT at trashed vault path (was released)     -> DENY
--   W2: client INSERT at trashed vault path (never released)   -> DENY
--   W4: client INSERT at non-vault path                        -> ALLOW
--   W5: agency INSERT at trashed vault path                    -> ALLOW
--   D1: vault write policies exist and carry no deleted_at filter (structural)
--
-- SCOPE NOTE -- why there is no behavioural DELETE test here:
-- storage.objects carries a BEFORE DELETE ... FOR EACH STATEMENT trigger
-- (protect_objects_delete -> storage.protect_delete) that raises 42501 for
-- EVERY role, including the table owner:
--   "Direct deletion from storage tables is not allowed. Use the Storage API instead."
-- A denied DELETE is also a USING filter rather than a check, so RLS blocking
-- it raises nothing -- which makes the trigger's 42501 and a genuine RLS
-- denial indistinguishable by SQLSTATE. A SQL-based DELETE test would
-- therefore be either unrunnable, or worse, a false green. The DELETE policy
-- is covered structurally by D1 instead; end-to-end DELETE coverage belongs
-- in an API-level test that goes through the Storage service.
--
-- KNOWN GAP: the DELETE vector (a client wiping a trashed vault object) is
-- NOT covered behaviourally by this suite.
--
-- Placement: this section sits BEFORE the Cleanup block because
-- test_write_probe reuses test_set_auth, which that block drops.
--
-- Uses a separate disposable project 0000...0005 so the T1-T6 fixtures
-- (0003/0004) are never disturbed.

-- ---------------------------------------------------------------------------
-- W0: fixtures
-- ---------------------------------------------------------------------------
do $$
declare
  v_agency_id uuid;
  v_client_id uuid;
  v_proj uuid := '00000000-0000-0000-0000-000000000005';
begin
  select id into v_agency_id
  from public.users where role = 'agency' order by created_at asc limit 1;
  select id into v_client_id
  from public.users where role = 'client' order by created_at asc limit 1;

  if v_agency_id is null or v_client_id is null then
    raise exception 'W0 setup failed: need one QA agency and one QA client account';
  end if;

  -- clear any prior run
  delete from public.project_files where project_id = v_proj;
  delete from public.projects where id = v_proj;

  insert into public.projects (id, agency_id, client_id, client_suspended, project_name, status)
  values (v_proj, v_agency_id, v_client_id, false, 'Write Path Test Project', 'active');

  insert into public.project_files
    (project_id, file_name, file_path, file_size, is_vault, released_at, deleted_at)
  values
    -- W1 / W5 target: trashed vault file that WAS released
    (v_proj, 'w1-trashed-released.pdf',
     '00000000-0000-0000-0000-000000000005/w1-trashed-released.pdf',
     1024, true, now(), now()),
    -- W2 target: trashed vault file NEVER released (unpaid invoice -> trashed)
    (v_proj, 'w2-trashed-never-released.pdf',
     '00000000-0000-0000-0000-000000000005/w2-trashed-never-released.pdf',
     1024, true, null, now()),
    -- W4 target: ordinary non-vault file
    (v_proj, 'w4-regular.pdf',
     '00000000-0000-0000-0000-000000000005/w4-regular.pdf',
     1024, false, null, null);
end $$;

-- ---------------------------------------------------------------------------
-- Helper: probe whether an INSERT is permitted for a role at a given path.
--
-- NOTHING IS PERSISTED. An ALLOWED insert is immediately undone by raising
-- inside the same PL/pgSQL block: a block with an EXCEPTION handler runs in a
-- subtransaction, and catching an exception rolls back every change made
-- within the block. This matters because storage.protect_delete() makes it
-- impossible to remove a storage.objects row with SQL afterwards, so an
-- allowed insert would otherwise leave a permanent orphan row in the
-- production workspace_files bucket.
--
-- Returns 'DENIED', 'ALLOWED', or 'ERROR:<sqlstate>'.
-- ---------------------------------------------------------------------------
create or replace function test_write_probe(p_role user_role, p_path text)
returns text language plpgsql as $$
declare
  v_inserted boolean := false;
  v_outcome  text;
begin
  perform test_set_auth(p_role, 'write-test@' || p_role::text || '.com');
  set local role authenticated;

  begin
    insert into storage.objects (bucket_id, name) values ('workspace_files', p_path);
    v_inserted := true;
    -- Force the subtransaction to roll back so the row never persists.
    raise exception '__probe_rollback__';
  exception
    when insufficient_privilege then v_outcome := 'DENIED';
    when others then
      v_outcome := case when v_inserted then 'ALLOWED' else 'ERROR:' || sqlstate end;
  end;

  reset role;
  return v_outcome;
end $$;

-- ---------------------------------------------------------------------------
-- W1: client INSERT at trashed vault path (was released) -> DENY
-- ---------------------------------------------------------------------------
do $$
declare v text;
begin
  v := test_write_probe('client', '00000000-0000-0000-0000-000000000005/w1-trashed-released.pdf');
  if v <> 'DENIED' then
    raise exception 'W1 FAILED: client INSERT at trashed vault path returned % (expected DENIED)', v;
  end if;
  raise notice 'W1 PASSED: client denied INSERT at trashed vault path (was released)';
end $$;

-- ---------------------------------------------------------------------------
-- W2: client INSERT at trashed vault path, NEVER released -> DENY
-- This is the exact inversion 040 closes: before 040 the pf.deleted_at IS NULL
-- filter made this row invisible to the policy, so the client leg was allowed.
-- ---------------------------------------------------------------------------
do $$
declare v text;
begin
  v := test_write_probe('client', '00000000-0000-0000-0000-000000000005/w2-trashed-never-released.pdf');
  if v <> 'DENIED' then
    raise exception 'W2 FAILED: client INSERT at trashed+unreleased vault path returned % (expected DENIED)', v;
  end if;
  raise notice 'W2 PASSED: client denied INSERT at trashed+unreleased vault path';
end $$;

-- ---------------------------------------------------------------------------
-- W4: client INSERT at non-vault path -> ALLOW (no regression)
-- ---------------------------------------------------------------------------
do $$
declare v text;
begin
  v := test_write_probe('client', '00000000-0000-0000-0000-000000000005/w4-regular.pdf');
  if v <> 'ALLOWED' then
    raise exception 'W4 FAILED: client INSERT at non-vault path returned % (expected ALLOWED)', v;
  end if;
  raise notice 'W4 PASSED: client allowed INSERT at non-vault path';
end $$;

-- ---------------------------------------------------------------------------
-- W5: agency INSERT at trashed vault path -> ALLOW (studio bypass intact)
-- Proves the bypass holds even when the target is vault + trashed.
-- ---------------------------------------------------------------------------
do $$
declare v text;
begin
  v := test_write_probe('agency', '00000000-0000-0000-0000-000000000005/w1-trashed-released.pdf');
  if v <> 'ALLOWED' then
    raise exception 'W5 FAILED: agency INSERT at trashed vault path returned % (expected ALLOWED)', v;
  end if;
  raise notice 'W5 PASSED: agency allowed INSERT at trashed vault path (bypass intact)';
end $$;

-- ---------------------------------------------------------------------------
-- D1: vault write policies exist and carry no deleted_at filter (structural)
-- This is the DELETE-path guarantee. See the scope note at the top of this
-- section for why the DELETE policy cannot be exercised behaviourally via SQL.
-- ---------------------------------------------------------------------------
do $$
declare
  v_missing text;
begin
  select string_agg(want.policyname, ', ')
    into v_missing
  from unnest(array['workspace_files_insert', 'workspace_files_delete']) as want(policyname)
  where not exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename  = 'objects'
      and policyname = want.policyname
  );

  if v_missing is not null then
    raise exception 'D1 FAILED: missing storage policy/policies: %', v_missing;
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'storage'
      and tablename  = 'objects'
      and policyname in ('workspace_files_insert', 'workspace_files_delete')
      and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ilike '%deleted_at%'
  ) then
    raise exception 'D1 FAILED: deleted_at filter still present in vault write policies';
  end if;

  raise notice 'D1 PASSED: vault write policies present and carry no deleted_at filter';
end $$;

-- ---------------------------------------------------------------------------
-- Cleanup
-- ---------------------------------------------------------------------------
do $$
begin
  -- write-path fixtures (040).
  -- NOTE: storage.objects is deliberately NOT touched here. test_write_probe
  -- never persists a row (it rolls its own subtransaction back), and
  -- storage.protect_delete() would reject a direct DELETE anyway.
  delete from public.project_files where project_id = '00000000-0000-0000-0000-000000000005';
  delete from public.projects where id = '00000000-0000-0000-0000-000000000005';
  drop function if exists test_write_probe(user_role, text);

  delete from public.project_files where project_id in (
    '00000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000004'
  );
  delete from public.projects where id in (
    '00000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000004'
  );
  -- Keep test users; harmless. Or delete:
  -- delete from public.users where id in (
  --   '00000000-0000-0000-0000-000000000001',
  --   '00000000-0000-0000-0000-000000000002'
  -- );
  drop function if exists test_set_auth(user_role, text);
  raise notice 'Cleanup complete. All 036/038/040 regression tests passed.';
end $$;
