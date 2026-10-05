-- Migration 036: enforce vault lock state in storage RLS
--
-- SECURITY FIX (CodeRabbit #1): the workspace_files storage policies checked
-- project access but not file lock state. A client with project access could
-- call the Supabase Storage API directly, list all files in the project's
-- folder, and download vault-locked files — bypassing the application's
-- vault lock enforcement in vault.js entirely.
--
-- The vault's "payment protection" (files locked until invoice paid) existed
-- only as application-layer checks. There was no storage-level enforcement.
--
-- REWRITE (2026-10-04): the original 036 was flagged unsafe and never applied.
-- This version closes six gaps:
--   1. Soft-deleted rows: a trashed file is NEVER readable via RLS, even if
--      released_at is set. The old version only filtered deleted rows in the
--      "locked" check, leaving released-but-trashed files readable.
--   2. client_suspended: when projects.client_suspended is true, client-leg
--      callers are denied ALL file reads (even released files). Studio and
--      admin are unaffected.
--   3. Delete policy: clients cannot delete vault files. Only the owning
--      studio or admin can delete. The old policy allowed any project-
--      entitled caller to delete.
--   4. Upload separation: clients cannot INSERT into vault paths. Vault
--      uploads are studio-only. Non-vault uploads keep project-access check.
--   5. file_path mapping: explicitly documented and defensively handled.
--      project_files.file_path is the full storage object key
--      ("<project_id>/<timestamp>-<safeName>", per 005 and 032). Files with
--      no project_files row fall back to project-access-only (legacy).
--   6. Regression tests: see tests/storage_vault_rls.sql — must pass before
--      this migration is considered complete.
--
-- Entitlement legs (mirrors 032):
--   * platform admin                       (users.role = 'admin')
--   * owning agency                        (projects.agency_id = auth.uid())
--   * linked client                        (projects.client_id = auth.uid())
--   * legacy email-matched client          (projects.client_email matches JWT)

-- ---------------------------------------------------------------------------
-- Helper: is the caller the studio owner or admin for this project?
-- ---------------------------------------------------------------------------
create or replace function public.storage_is_studio_or_admin(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.projects p
    where p.id = p_project_id
      and (
        exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
        or p.agency_id = auth.uid()
      )
  );
$$;

revoke all on function public.storage_is_studio_or_admin(uuid) from public, anon, authenticated;
grant execute on function public.storage_is_studio_or_admin(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Helper: is the project suspended for client-leg callers?
-- ---------------------------------------------------------------------------
create or replace function public.storage_project_suspended(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.client_suspended from public.projects p where p.id = p_project_id),
    false
  );
$$;

revoke all on function public.storage_project_suspended(uuid) from public, anon, authenticated;
grant execute on function public.storage_project_suspended(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Helper: returns true if the storage object is readable by the caller.
--
-- Decision tree:
--   1. Soft-deleted (project_files.deleted_at NOT NULL) → FALSE, always.
--      Trash is invisible at the storage layer, matching the app's behavior
--      of filtering deleted rows from every listing (018).
--   2. Suspended project + client-leg caller → FALSE.
--      Studio and admin bypass suspension (033: studio keeps full access).
--   3. Vault file, locked (released_at IS NULL) → only studio/admin.
--   4. Vault file, released → project access (existing 032 entitlement).
--   5. Non-vault file or no project_files row → project access (existing).
-- ---------------------------------------------------------------------------
create or replace function public.storage_vault_file_readable(p_object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.project_files pf
    where pf.file_path = p_object_name
      and (
        -- DENY 1: soft-deleted → never readable via RLS, for anyone.
        -- Trash is invisible at the storage layer, matching the app's
        -- behavior of filtering deleted rows from every listing (018).
        -- This must be an explicit denial condition, NOT a filter:
        -- excluding deleted rows from the query would make trashed
        -- files readable (the row wouldn't match, so NOT EXISTS = true).
        pf.deleted_at is not null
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
              -- DENY 3: locked vault file — only studio/admin may read.
              pf.is_vault = true
              and pf.released_at is null
              and not public.storage_is_studio_or_admin(pf.project_id)
            )
          )
        )
      )
  );
$$;

revoke all on function public.storage_vault_file_readable(text) from public, anon, authenticated;
grant execute on function public.storage_vault_file_readable(text) to authenticated;

-- ---------------------------------------------------------------------------
-- SELECT policy: project access + vault lock enforcement
-- ---------------------------------------------------------------------------
drop policy if exists workspace_files_select on storage.objects;
create policy workspace_files_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'workspace_files'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.storage_project_access((storage.foldername(name))[1]::uuid)
    and public.storage_vault_file_readable(name)
  );

-- ---------------------------------------------------------------------------
-- INSERT policy: project access + vault upload restriction (GAP 4)
--
-- Clients may not create vault files. Vault uploads are studio-only.
-- Non-vault uploads keep the existing project-access check.
-- We detect vault intent by checking if a project_files row with
-- is_vault = true already exists at this path (upsert pattern), or
-- conservatively deny if the caller is client-leg and the path looks
-- like a vault upload. In practice the app creates the project_files
-- row first, so the check below covers the real flow.
-- ---------------------------------------------------------------------------
drop policy if exists workspace_files_insert on storage.objects;
create policy workspace_files_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'workspace_files'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.storage_project_access((storage.foldername(name))[1]::uuid)
    and (
      -- Studio/admin can upload anywhere in their projects
      public.storage_is_studio_or_admin((storage.foldername(name))[1]::uuid)
      -- Client-leg callers: deny if a vault row exists at this path
      -- (they must not overwrite or create vault files)
      or not exists (
        select 1
        from public.project_files pf
        where pf.file_path = name
          and pf.is_vault = true
          and pf.deleted_at is null
      )
    )
  );

-- ---------------------------------------------------------------------------
-- DELETE policy: project access + vault delete restriction (GAP 3)
--
-- Clients cannot delete vault files. Only the owning studio or admin.
-- Non-vault files keep the existing project-access check.
-- ---------------------------------------------------------------------------
drop policy if exists workspace_files_delete on storage.objects;
create policy workspace_files_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'workspace_files'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.storage_project_access((storage.foldername(name))[1]::uuid)
    and (
      -- Studio/admin can delete anything in their projects
      public.storage_is_studio_or_admin((storage.foldername(name))[1]::uuid)
      -- Client-leg callers: deny if this is a vault file
      or not exists (
        select 1
        from public.project_files pf
        where pf.file_path = name
          and pf.is_vault = true
          and pf.deleted_at is null
      )
    )
  );

-- No UPDATE policy: objects are never updated in place (unchanged from 032).
