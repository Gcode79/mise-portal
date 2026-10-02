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
-- This migration adds a vault-aware check to the select policy:
--   - Studio (agency owner) and admin: can read all files (locked or not)
--   - Clients: can only read vault files where released_at IS NOT NULL,
--     plus all non-vault files
--
-- The check joins storage.objects against public.project_files on the
-- file_path = object name. Files with no project_files row (legacy or
-- non-vault uploads) keep the previous project-access-only behavior.

-- Helper: returns true if the object is readable by the current user,
-- enforcing vault lock state for clients.
create or replace function public.storage_vault_file_readable(p_object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    -- A locked vault file exists at this path, and the caller is a client
    -- (not the agency owner or an admin)
    select 1
    from public.project_files pf
    where pf.file_path = p_object_name
      and pf.is_vault = true
      and pf.released_at is null
      and pf.deleted_at is null
      and not exists (
        -- Caller is the agency owner or an admin: studio can always read
        select 1
        from public.projects p
        join public.users u on u.id = auth.uid()
        where p.id = pf.project_id
          and (u.role = 'admin' or p.agency_id = auth.uid())
      )
  );
$$;

revoke all on function public.storage_vault_file_readable(text) from public, anon, authenticated;
grant execute on function public.storage_vault_file_readable(text) to authenticated;

-- Replace the select policy with the vault-aware version.
drop policy if exists workspace_files_select on storage.objects;
create policy workspace_files_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'workspace_files'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.storage_project_access((storage.foldername(name))[1]::uuid)
    and public.storage_vault_file_readable(name)
  );
