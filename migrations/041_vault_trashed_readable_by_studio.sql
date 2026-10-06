-- 041_vault_trashed_readable_by_studio.sql
--
-- Lets the owning studio (and platform admins) see trashed vault files through
-- the Storage API, so the API can resolve and delete them.
--
-- Run AFTER 038 and 040.
--
-- ---------------------------------------------------------------------------
-- WHY
-- ---------------------------------------------------------------------------
-- The Storage API resolves an object row BEFORE deleting it, and that lookup
-- runs under workspace_files_select -> storage_vault_file_readable. Migration
-- 038 put `pf.deleted_at is not null` at the top level of that function's
-- blocker, denying trashed files to EVERYONE including the owning studio.
--
-- The consequence, measured in this project with an agency JWT:
--
--   vault file, deleted_at NULL     -> remove() succeeds, full record returned
--   vault file, deleted_at set      -> remove() returns data:[], object survives
--   non-vault file, deleted_at NULL -> remove() succeeds, full record returned
--
-- Only deleted_at varies, and the predicates inside workspace_files_delete do
-- not reference deleted_at at all, so the DELETE policy was never the blocker.
-- The lookup was. A studio that trashes a vault file cannot delete it through
-- the API, because the API cannot see it.
--
-- This widens the READ path for exactly one case, so the API lookup succeeds
-- and the sanctioned Storage API delete works end to end -- bytes included,
-- which an RPC or a metadata-only purge could not achieve.
--
-- ---------------------------------------------------------------------------
-- SCOPE OF THE WIDENING -- read this
-- ---------------------------------------------------------------------------
-- Exactly one case changes: trashed AND vault AND caller is the owning studio
-- for that project (or a platform admin). Everything else is byte-identical to
-- the 038 definition:
--
--   trashed + vault  + owning studio/admin  ->  readable   (WAS: denied)  CHANGED
--   trashed + vault  + client                ->  denied              unchanged
--   trashed + vault  + non-owning studio     ->  denied              unchanged
--   trashed + NON-vault + anyone             ->  denied              unchanged
--   non-trashed (all cases, vault or not)    ->  unchanged           unchanged
--
-- The client-facing vault promise from 038 is fully intact. DENY 1 still fires
-- for every client, for every anon call, and for every studio that does not own
-- the project. DENY 2 (suspended project) and DENY 3 (locked vault file) are
-- untouched and still only evaluated when deleted_at IS NULL.
--
-- The new visibility is granted to the studio because the studio owns that
-- content and trash/restore cannot work without seeing it. If the product
-- instead intends "trashed means invisible to everyone until swept", this is the
-- wrong migration and the purge gap should be closed another way.
--
-- ---------------------------------------------------------------------------
-- TEST IMPACT -- two existing assertions now invert
-- ---------------------------------------------------------------------------
-- tests/storage_vault_rls.sql asserts the OLD behaviour in two places, and both
-- will fail after this migration is applied. They are not regressions; they are
-- the intended change, and they should be updated to expect ALLOW:
--
--   T3-leg  "studio denied trashed file via RLS"                    -> now ALLOW
--   T3b-b  "studio denied trashed+unreleased file via RLS"          -> now ALLOW
--
-- T3a and T3b-a (client denied on trashed files) must keep passing unchanged;
-- they are the guard proving the client promise survived. The comment in that
-- suite noting the studio "uses admin client in app" is now obsolete for vault
-- files.
--
-- tests/storage-vault-delete-api.live.mjs "agency CAN delete a trashed vault
-- object" is expected to go green, because storage.remove() can finally resolve
-- the row.

create or replace function public.storage_vault_file_readable(p_object_name text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select not exists (
    select 1
    from public.project_files pf
    where pf.file_path = p_object_name
      and (
        -- DENY 1: soft-deleted -> not readable via RLS, EXCEPT that the owning
        -- studio of that project and platform admins may read a trashed VAULT
        -- file. Still a separate OR term, not a filter inside the blocker.
        --
        -- storage_is_studio_or_admin(pf.project_id) is exactly "admin, or the
        -- agency that owns this project" -- the same predicate DENY 2 and DENY 3
        -- already use -- so the widening reuses one proven helper rather than
        -- introducing a second ownership test.
        --
        -- Scoped to is_vault = true on purpose: trashed NON-vault files stay
        -- denied to everyone, including the studio. That keeps this a surgical
        -- change rather than a general "trash is visible to the owner" rule.
        (
          pf.deleted_at is not null
          and not (pf.is_vault = true and public.storage_is_studio_or_admin(pf.project_id))
        )
        or (
          pf.deleted_at is null
          and (
            -- DENY 2: suspended project blocks client-leg callers entirely.
            -- Studio/admin bypass: they keep full access per 033.
            (
              public.storage_project_suspended(pf.project_id)
              and not public.storage_is_studio_or_admin(pf.project_id)
            )
            or (
              -- DENY 3: locked vault file -- only studio/admin may read.
              pf.is_vault = true
              and pf.released_at is null
              and not public.storage_is_studio_or_admin(pf.project_id)
            )
          )
        )
      )
  );
$$;

comment on function public.storage_vault_file_readable(text) is
  'Vault read authorization. Trashed files are denied to everyone except the owning studio '
  'and platform admins, for vault files only. See migration 041 header for the scope table '
  'and the two test assertions that invert.';

-- Grants unchanged from 038, restated so this migration is self-contained.
revoke all on function public.storage_vault_file_readable(text) from public;
revoke all on function public.storage_vault_file_readable(text) from anon;
revoke all on function public.storage_vault_file_readable(text) from authenticated;
grant execute on function public.storage_vault_file_readable(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Verification
-- ---------------------------------------------------------------------------
-- Structural and catalog assertions only. This migration deliberately creates
-- no rows: the behavioural proof lives in tests/storage_vault_rls.sql (SQL/RLS
-- engine) and tests/storage-vault-delete-api.live.mjs (real Storage API).
-- ---------------------------------------------------------------------------
do $$
declare
  v_found          boolean;
  v_is_secdef      boolean;
  v_search_path    text;
  v_src            text;
  v_studio_uses    integer;
  v_trashed_guards integer;
  v_public_exec    boolean;
  v_anon_exec      boolean;
  v_auth_exec      boolean;
  v_policy_refs    boolean;
begin
  select p.prosecdef,
         p.proconfig,
         p.prosrc,
         true
    into v_is_secdef, v_search_path, v_src, v_found
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'storage_vault_file_readable'
     and pg_get_function_identity_arguments(p.oid) = 'p_object_name text';

  if v_found is null then
    raise exception '041 verification failed: storage_vault_file_readable(text) not found';
  end if;

  if v_is_secdef is not true then
    raise exception '041 verification failed: function is no longer SECURITY DEFINER';
  end if;

  if v_search_path is null or v_search_path::text !~ 'public' then
    raise exception '041 verification failed: search_path is %, expected public', v_search_path;
  end if;

  -- The widening reuses storage_is_studio_or_admin. Before 041 it appeared twice
  -- (DENY 2 and DENY 3); the new DENY 1 clause makes it three.
  v_studio_uses := length(v_src) - length(replace(v_src, 'storage_is_studio_or_admin', ''));
  v_studio_uses := v_studio_uses / length('storage_is_studio_or_admin');
  if v_studio_uses < 3 then
    raise exception '041 verification failed: expected >= 3 storage_is_studio_or_admin uses (DENY 1 widening + DENY 2 + DENY 3), found %', v_studio_uses;
  end if;

  -- The client-facing soft-delete deny must survive.
  v_trashed_guards := length(v_src) - length(replace(v_src, 'deleted_at is not null', ''));
  v_trashed_guards := v_trashed_guards / length('deleted_at is not null');
  if v_trashed_guards < 1 then
    raise exception '041 verification failed: the deleted_at IS NOT NULL guard is missing -- the client deny would be gone';
  end if;

  -- The widening must stay scoped to vault files.
  if v_src !~* 'is_vault\s*=\s*true\s+and\s+public\.storage_is_studio_or_admin' then
    raise exception '041 verification failed: DENY 1 is not scoped to is_vault = true with the studio bypass';
  end if;

  -- grantee 0 in aclexplode output means PUBLIC
  select exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    cross join lateral aclexplode(p.proacl) a
   where n.nspname = 'public'
     and p.proname = 'storage_vault_file_readable'
     and a.grantee = 0
     and a.privilege_type = 'EXECUTE'
  ) into v_public_exec;

  select exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_roles r on r.rolname = 'anon'
    cross join lateral aclexplode(p.proacl) a
   where n.nspname = 'public'
     and p.proname = 'storage_vault_file_readable'
     and a.grantee = r.oid
     and a.privilege_type = 'EXECUTE'
  ) into v_anon_exec;

  select exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_roles r on r.rolname = 'authenticated'
    cross join lateral aclexplode(p.proacl) a
   where n.nspname = 'public'
     and p.proname = 'storage_vault_file_readable'
     and a.grantee = r.oid
     and a.privilege_type = 'EXECUTE'
  ) into v_auth_exec;

  if v_public_exec then
    raise exception '041 verification failed: PUBLIC holds EXECUTE';
  end if;

  if v_anon_exec then
    raise exception '041 verification failed: anon holds EXECUTE';
  end if;

  if v_auth_exec is not true then
    raise exception '041 verification failed: authenticated is missing EXECUTE';
  end if;

  -- The SELECT policy must still delegate to this function.
  select exists (
    select 1
    from pg_policies
    where schemaname = 'storage'
      and tablename  = 'objects'
      and policyname = 'workspace_files_select'
      and qual ilike '%storage_vault_file_readable%'
  ) into v_policy_refs;

  if v_policy_refs is not true then
    raise exception '041 verification failed: workspace_files_select no longer references storage_vault_file_readable';
  end if;

  raise notice 'Migration 041 applied: trashed vault files readable by owning studio/admin (see header: T3-leg and T3b-b now invert)';
end $$;
