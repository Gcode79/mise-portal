-- 032_workspace_files_storage_rls.sql
--
-- Bucket-level RLS for the private `workspace_files` bucket.
--
-- WHY: three server code paths touch this bucket with the CALLER's key
-- (locals.supabase), not the admin client:
--   * dashboard/[id] upload action      -> storage.upload   (INSERT)
--   * dashboard/[id] orphan cleanup     -> storage.remove   (DELETE)
--   * dashboard/[id] download action    -> storage.createSignedUrl (SELECT)
-- Everything else (vault byte/preview routes, the storage-cleanup sweep,
-- settings avatars) already uses the admin client, which bypasses RLS.
-- Until this migration, the user-keyed paths were guarded ONLY by the
-- server-side checks in +page.server.js. These policies add the storage
-- layer as a backstop: even if a server check regresses, a caller can only
-- touch objects inside projects they are entitled to.
--
-- KEY LAYOUT: object keys are "<project_id>/<timestamp>-<safeName>"
-- (dashboard/[id] upload action). The project id is the first path
-- segment, extracted with storage.foldername(name)[1].
--
-- ENTITLEMENT (mirrors canAccessProject's server-side legs that can reach
-- the user-keyed paths):
--   * platform admin                       (users.role = 'admin')
--   * owning agency                        (projects.agency_id = auth.uid())
--   * linked client                        (projects.client_id = auth.uid())
--   * legacy email-matched client          (projects.client_email matches the
--                                           JWT email, case-insensitive)
-- Magic-invite members are DELIBERATELY excluded: they 404 on
-- dashboard/[id] (no projects-RLS leg), so they can never reach the
-- user-keyed storage calls. Member upload is a deferred product decision,
-- not an oversight — extend the helper when it ships.
--
-- The helper is SECURITY DEFINER because an email-matched legacy client
-- may have no SELECT leg on public.projects themselves; the policy must
-- still be able to evaluate their entitlement. search_path is pinned to
-- public (same discipline as migration 031).
--
-- No UPDATE policy: nothing updates objects in place. Deny by default.

-- ---------------------------------------------------------------------------
-- Entitlement helper
-- ---------------------------------------------------------------------------
create or replace function public.storage_project_access(p_project_id uuid)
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
        or p.client_id = auth.uid()
        or (
          p.client_email is not null
          and auth.jwt() ->> 'email' is not null
          and lower(p.client_email) = lower(auth.jwt() ->> 'email')
        )
      )
  );
$$;

revoke all on function public.storage_project_access(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Bucket policies (workspace_files only)
-- ---------------------------------------------------------------------------

-- Drop the dashboard-created bucket-wide policies if they exist. They were
-- hand-added (default wizard names, not from any migration) with a predicate
-- of ONLY `bucket_id = 'workspace_files'` — no project or path check, so any
-- authenticated user could read every object's metadata and upload anywhere.
--
-- This drop is REQUIRED, not cosmetic. Postgres OR's multiple PERMISSIVE
-- policies for the same command, so leaving them in place would make the
-- entitlement-scoped policies below inert: the old one still grants, and no
-- amount of tightening here could deny it.
drop policy if exists "Allow authenticated reads"   on storage.objects;
drop policy if exists "Allow authenticated uploads" on storage.objects;

-- First path segment must be a uuid; anything else fails closed without
-- raising a cast exception.
-- NOTE: storage.foldername() is provided by Supabase storage; the avatars
-- bucket policies (migration 017) already depend on it.

drop policy if exists workspace_files_select on storage.objects;
create policy workspace_files_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'workspace_files'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.storage_project_access((storage.foldername(name))[1]::uuid)
  );

drop policy if exists workspace_files_insert on storage.objects;
create policy workspace_files_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'workspace_files'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.storage_project_access((storage.foldername(name))[1]::uuid)
  );

drop policy if exists workspace_files_delete on storage.objects;
create policy workspace_files_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'workspace_files'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.storage_project_access((storage.foldername(name))[1]::uuid)
  );

-- No update policy: objects are never updated in place.
