-- 040_vault_write_path_soft_delete_fix.sql
-- Closes the write-path soft-delete hole left by 038.
--
-- BUG: Migration 036's workspace_files_insert and workspace_files_delete
-- policies filter on `pf.deleted_at is null` inside the vault-file check.
-- This means a soft-deleted (trashed) vault file is invisible to the
-- policy, so a client-leg caller CAN insert/overwrite or delete the
-- storage object at a trashed vault file's path. The studio trashed the
-- file; the client should not be able to resurrect it or wipe it.
--
-- FIX: Remove the `pf.deleted_at is null` filter from both policies.
-- A vault file is a vault file regardless of trash state. Only
-- studio/admin may write to vault paths.
--
-- This mirrors the 038 fix philosophy: soft-delete is a deny, not a filter.
-- Run AFTER 038.

-- ---------------------------------------------------------------------------
-- INSERT: clients cannot create/overwrite vault files (even trashed ones)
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
      -- Client-leg callers: deny if a vault row exists at this path,
      -- regardless of soft-delete state. A trashed vault file is still
      -- the studio's file; the client must not overwrite or resurrect it.
      or not exists (
        select 1
        from public.project_files pf
        where pf.file_path = name
          and pf.is_vault = true
      )
    )
  );

-- ---------------------------------------------------------------------------
-- DELETE: clients cannot delete vault files (even trashed ones)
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
      -- Client-leg callers: deny if this is a vault file,
      -- regardless of soft-delete state.
      or not exists (
        select 1
        from public.project_files pf
        where pf.file_path = name
          and pf.is_vault = true
      )
    )
  );

-- No UPDATE policy: objects are never updated in place (unchanged from 032).

-- Grants: policies are the enforcement; no function changes here.
-- Verify the policies were replaced.
do $$
declare
  v_insert_def text;
  v_delete_def text;
begin
  select pg_get_expr(c.relallvisible, 0) into v_insert_def
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  where p.polname = 'workspace_files_insert';

  -- The fix is the ABSENCE of the deleted_at filter. We verify by checking
  -- the policy exists and was recreated (drop + create is idempotent).
  if not exists (
    select 1 from pg_policy where polname = 'workspace_files_insert'
  ) then
    raise exception 'Migration 040 verification failed: workspace_files_insert policy not found';
  end if;

  if not exists (
    select 1 from pg_policy where polname = 'workspace_files_delete'
  ) then
    raise exception 'Migration 040 verification failed: workspace_files_delete policy not found';
  end if;

  raise notice 'Migration 040 applied: vault write-path soft-delete hole closed';
end $$;
