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
--   T3: Soft-deleted file → denied for everyone (even studio via RLS)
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

  -- Test users (roles per codebase: 'admin', 'agency', 'client')
  insert into public.users (id, role) values
    (v_agency_id, 'agency'),
    (v_client_id, 'client')
  on conflict (id) do update set role = excluded.role;

  -- Normal project: agency owns, client linked
  insert into public.projects (id, agency_id, client_id, client_suspended, project_name, status)
  values (v_project_id, v_agency_id, v_client_id, false, 'Test Project', 'active');

  -- Suspended project
  insert into public.projects (id, agency_id, client_id, client_suspended, project_name, status)
  values (v_suspended_project_id, v_agency_id, v_client_id, true, 'Suspended Test Project', 'active');

  -- Test files (file_path = storage object key)
  insert into public.project_files
    (project_id, file_path, is_vault, released_at, deleted_at)
  values
    -- T1: locked vault file
    (v_project_id, '00000000-0000-0000-0000-000000000003/locked-file.pdf', true, null, null),
    -- T2: released vault file
    (v_project_id, '00000000-0000-0000-0000-000000000003/released-file.pdf', true, now(), null),
    -- T3: soft-deleted (was released, now trashed)
    (v_project_id, '00000000-0000-0000-0000-000000000003/trashed-file.pdf', true, now(), now()),
    -- T3b: soft-deleted + NEVER released (unpaid invoice, then trashed) — critical case
    (v_project_id, '00000000-0000-0000-0000-000000000003/trashed-locked-file.pdf', true, null, now()),
    -- T5: non-vault file
    (v_project_id, '00000000-0000-0000-0000-000000000003/regular-doc.pdf', false, null, null),
    -- T4: released file in suspended project
    (v_suspended_project_id, '00000000-0000-0000-0000-000000000004/suspended-released.pdf', true, now(), null);
end $$;

-- ---------------------------------------------------------------------------
-- Helper: set auth context for a given user
-- ---------------------------------------------------------------------------
create or replace function test_set_auth(p_user_id uuid, p_email text default null)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_user_id::text,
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
  perform test_set_auth('00000000-0000-0000-0000-000000000002', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/locked-file.pdf') into v_result;
  if v_result then
    raise exception 'T1 FAILED: client can read locked vault file';
  else
    raise notice 'T1 PASSED: client denied locked vault file';
  end if;

  -- As studio: should be TRUE (allowed)
  perform test_set_auth('00000000-0000-0000-0000-000000000001', 'studio@test.com');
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
  perform test_set_auth('00000000-0000-0000-0000-000000000002', 'client@test.com');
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
  perform test_set_auth('00000000-0000-0000-0000-000000000002', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/trashed-file.pdf') into v_result;
  if v_result then
    raise exception 'T3 FAILED: client can read trashed file';
  else
    raise notice 'T3 PASSED: client denied trashed file';
  end if;

  -- Studio via RLS: also denied (trash is invisible at storage layer)
  perform test_set_auth('00000000-0000-0000-0000-000000000001', 'studio@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/trashed-file.pdf') into v_result;
  if v_result then
    raise exception 'T3 FAILED: studio can read trashed file via RLS';
  else
    raise notice 'T3 PASSED: studio denied trashed file via RLS (uses admin client in app)';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- T3b: Soft-deleted + NEVER released (GAP 1 critical case)
-- A vault file with unpaid invoice that was trashed must NEVER be readable.
-- This is the inversion bug: deleted_at was ANDed inside the blocker, so
-- trashed+locked files were readable. Must be denied for everyone.
-- ---------------------------------------------------------------------------
do $$
declare
  v_result boolean;
begin
  -- Client: denied (critical — unpaid invoice + trashed = still locked)
  perform test_set_auth('00000000-0000-0000-0000-000000000002', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/trashed-locked-file.pdf') into v_result;
  if v_result then
    raise exception 'T3b FAILED: client can read trashed+unreleased file (vault promise inverted!)';
  else
    raise notice 'T3b PASSED: client denied trashed+unreleased file';
  end if;

  -- Studio via RLS: also denied
  perform test_set_auth('00000000-0000-0000-0000-000000000001', 'studio@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/trashed-locked-file.pdf') into v_result;
  if v_result then
    raise exception 'T3b FAILED: studio can read trashed+unreleased file via RLS';
  else
    raise notice 'T3b PASSED: studio denied trashed+unreleased file via RLS';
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
  perform test_set_auth('00000000-0000-0000-0000-000000000002', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000004/suspended-released.pdf') into v_result;
  if v_result then
    raise exception 'T4 FAILED: client can read file in suspended project';
  else
    raise notice 'T4 PASSED: client denied in suspended project';
  end if;

  -- Studio: allowed (suspension only affects client leg)
  perform test_set_auth('00000000-0000-0000-0000-000000000001', 'studio@test.com');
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
  perform test_set_auth('00000000-0000-0000-0000-000000000002', 'client@test.com');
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
  perform test_set_auth('00000000-0000-0000-0000-000000000002', 'client@test.com');
  select public.storage_vault_file_readable('00000000-0000-0000-0000-000000000003/no-row-file.pdf') into v_result;
  if not v_result then
    raise exception 'T6 FAILED: legacy file without row denied';
  else
    raise notice 'T6 PASSED: legacy file falls back to project-access';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Cleanup
-- ---------------------------------------------------------------------------
do $$
begin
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
  drop function if exists test_set_auth(uuid, text);
  raise notice 'Cleanup complete. All 036 regression tests passed.';
end $$;
