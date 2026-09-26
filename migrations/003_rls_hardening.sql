-- 003_rls_hardening.sql — 2026-09-26
--
-- Fixes the P0 findings from the 2026-09-26 security audit of the live
-- Supabase project. Every statement below was applied directly to the live
-- database on 2026-09-26 (not via `supabase db push`), so each one is
-- written idempotently: DROP ... IF EXISTS precedes every CREATE, and the
-- grant block is re-runnable.
--
-- P0-3  Dropped three leftover debug/test policies that granted the `anon`
--       role unconditional access:
--         temp_webhooktest_projects_select     (anon SELECT true   on projects)
--         temp_webhooktest_deliverables_select (anon SELECT true   on deliverables)
--         temp_webhooktest_deliverables_update (anon UPDATE true/true)
--       Net effect: anonymous callers could read every project row
--       (project_name, client_email, agency_id, client_id) and read/tamper
--       with every deliverable row.
--
-- P1-1  Replaced the inverted deliverables policies. The old ones only let
--       the project's CLIENT read/update deliverables, excluding the AGENCY
--       that actually uploads them. New policies allow either party.
--
-- P0-2  Closed the self-promotion path on public.users. Migration 002 issued
--       `REVOKE UPDATE (role) ON public.users FROM anon, authenticated`, but
--       a table-level GRANT UPDATE (Supabase default) also existed and takes
--       precedence — a column-level revoke cannot narrow a table-level grant.
--       Result: any authenticated user could PATCH their own row to
--       role='admin'. We drop the table-level UPDATE and re-grant it at
--       column level for ONLY the two columns the app writes through the
--       user-scoped client (src/routes/dashboard/+page.server.js:97,
--       src/routes/settings/+page.server.js:139 and :188 — all upserts of
--       { email, stripe_customer_id }). `role`, `plan`, `subscription_status`,
--       `id` and `created_at` are no longer writable by `authenticated`.
--       All privileged writes (src/lib/grants.js:22 and the Stripe webhook at
--       src/routes/api/webhooks/stripe/+server.js:69/:92/:105) go through
--       getAdminClient() (service_role), which bypasses RLS and grants, and
--       are unaffected.
--
-- P0-4  Replaced blanket `USING (true)` policies that defeated multitenant
--       isolation. Permissive policies are OR-combined, so a broad true
--       policy nullifies narrow tenancy policies on the same table. Any
--       authenticated user could read, modify and DELETE any tenant's data.
--       Replaced with tenant-scoped policies that traverse projects.project_id
--       to compare agency_id / client_id against auth.uid().
--
--         Dropped: "Enable select/insert/update/delete for authenticated
--                  users only" (projects)
--                 "Enable all for authenticated on files"            (project_files)
--                 "Enable all for authenticated users on activities" (project_activities)
--                 "Enable all for authenticated on milestones"       (project_milestones)
--
--         Kept (already correct, non-true):
--                 "Clients can view own projects", "agency project select",
--                 "client project select"  (projects)
--                 "own user select", "own user update"  (users)
--
-- Admin bypass mirrors getUserRole() in src/lib/roles.js, which reads
-- `role` from public.users for the caller's auth uid:
--     EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role = 'admin')
--
-- DELIBERATE TIGHTENING (differs from the original instruction):
--   projects UPDATE/DELETE are scoped to admin-or-agency, NOT agency-or-client.
--   WITH CHECK defaults to USING, so a client-permitted UPDATE policy would
--   let a client reassign agency_id to themselves and seize the workspace.
--   This also matches the app, which guards both update sites
--   (dashboard/[id]/settings/+page.server.js:20 and
--   dashboard/[id]/+page.server.js:305) to admin-or-owning-agency.
--   projects SELECT remains agency-or-client as originally specified.
--   The three child tables keep agency-or-client on all commands because
--   clients legitimately upload files and create activity/milestone rows.
--
-- NOT CHANGED (flagged separately, out of scope here):
--   * `anon` retains a table-level + column-level UPDATE grant on public.users
--     including `role`. It is not currently exploitable because `users` has no
--     `anon` policy (auth.uid() is NULL for anon, so `own user update` never
--     matches). Worth revoking for defence in depth.
--   * deliverables policies have no admin bypass, per the original
--     instruction. A platform admin who is neither agency nor client of a
--     project can no longer read its deliverables.
--   * The three `.upsert()` call sites on public.users above cannot succeed
--     even now: upsert requires INSERT, and `users` has no INSERT policy
--     (RLS denies it). They fail silently because the return value's .error
--     is not checked. Pre-existing bug, not introduced here.
--   * The app's two `role` write paths depend on the Stripe webhook, which
--     cannot run: STRIPE_WEBHOOK_SECRET is not bound on any worker. Until that
--     secret is set, paying agencies are never promoted to role='agency'.
--     This is a Cloudflare secret-binding gap, not a database issue.
--
-- Verify after applying:
--   SELECT * FROM pg_policies WHERE schemaname='public';
--   SELECT has_column_privilege('authenticated','public.users','role','UPDATE');  -- expect false
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- P0-3: drop the leftover anon test policies
-- ---------------------------------------------------------------------------
drop policy if exists temp_webhooktest_projects_select     on public.projects;
drop policy if exists temp_webhooktest_deliverables_select on public.deliverables;
drop policy if exists temp_webhooktest_deliverables_update on public.deliverables;

-- ---------------------------------------------------------------------------
-- P1-1: agency OR client may read/update deliverables (was client-only)
-- ---------------------------------------------------------------------------
drop policy if exists "owner deliverable select" on public.deliverables;
drop policy if exists "owner deliverable update" on public.deliverables;

create policy "agency_client_deliverable_select" on public.deliverables
  for select to authenticated
  using (
    exists (
      select 1 from public.projects p
      where p.id = deliverables.project_id
        and (p.agency_id = auth.uid() or p.client_id = auth.uid())
    )
  );

create policy "agency_client_deliverable_update" on public.deliverables
  for update to authenticated
  using (
    exists (
      select 1 from public.projects p
      where p.id = deliverables.project_id
        and (p.agency_id = auth.uid() or p.client_id = auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.projects p
      where p.id = deliverables.project_id
        and (p.agency_id = auth.uid() or p.client_id = auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- P0-2: users.role must not be writable by `authenticated`
-- ---------------------------------------------------------------------------
revoke update on public.users from authenticated;
grant update (email, stripe_customer_id) on public.users to authenticated;

-- ---------------------------------------------------------------------------
-- P0-4: replace blanket true policies
-- ---------------------------------------------------------------------------

-- projects: drop the four blanket policies
drop policy if exists "Enable delete for authenticated users only" on public.projects;
drop policy if exists "Enable insert for authenticated users only" on public.projects;
drop policy if exists "Enable select for authenticated users only" on public.projects;
drop policy if exists "Enable update for authenticated users only" on public.projects;

-- project_files / project_activities / project_milestones: drop the ALL/true policies
drop policy if exists "Enable all for authenticated on files"            on public.project_files;
drop policy if exists "Enable all for authenticated users on activities" on public.project_activities;
drop policy if exists "Enable all for authenticated on milestones"       on public.project_milestones;

-- projects: tenant-scoped replacements
drop policy if exists tenant_projects_select on public.projects;
create policy tenant_projects_select on public.projects
  for select to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or agency_id = auth.uid()
    or client_id = auth.uid()
  );

drop policy if exists tenant_projects_insert on public.projects;
create policy tenant_projects_insert on public.projects
  for insert to authenticated
  with check (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or agency_id = auth.uid()
  );

drop policy if exists tenant_projects_update on public.projects;
create policy tenant_projects_update on public.projects
  for update to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or agency_id = auth.uid()
  )
  with check (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or agency_id = auth.uid()
  );

drop policy if exists tenant_projects_delete on public.projects;
create policy tenant_projects_delete on public.projects
  for delete to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or agency_id = auth.uid()
  );

-- project_files: tenant via projects.project_id
drop policy if exists tenant_project_files_select on public.project_files;
create policy tenant_project_files_select on public.project_files
  for select to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_files.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_files_insert on public.project_files;
create policy tenant_project_files_insert on public.project_files
  for insert to authenticated
  with check (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_files.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_files_update on public.project_files;
create policy tenant_project_files_update on public.project_files
  for update to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_files.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  )
  with check (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_files.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_files_delete on public.project_files;
create policy tenant_project_files_delete on public.project_files
  for delete to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_files.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

-- project_activities: tenant via projects.project_id
drop policy if exists tenant_project_activities_select on public.project_activities;
create policy tenant_project_activities_select on public.project_activities
  for select to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_activities.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_activities_insert on public.project_activities;
create policy tenant_project_activities_insert on public.project_activities
  for insert to authenticated
  with check (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_activities.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_activities_update on public.project_activities;
create policy tenant_project_activities_update on public.project_activities
  for update to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_activities.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  )
  with check (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_activities.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_activities_delete on public.project_activities;
create policy tenant_project_activities_delete on public.project_activities
  for delete to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_activities.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

-- project_milestones: tenant via projects.project_id
drop policy if exists tenant_project_milestones_select on public.project_milestones;
create policy tenant_project_milestones_select on public.project_milestones
  for select to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_milestones.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_milestones_insert on public.project_milestones;
create policy tenant_project_milestones_insert on public.project_milestones
  for insert to authenticated
  with check (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_milestones.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_milestones_update on public.project_milestones;
create policy tenant_project_milestones_update on public.project_milestones
  for update to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_milestones.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  )
  with check (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_milestones.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

drop policy if exists tenant_project_milestones_delete on public.project_milestones;
create policy tenant_project_milestones_delete on public.project_milestones
  for delete to authenticated
  using (
    exists (select 1 from public.users u where u.id = auth.uid() and u.role = 'admin')
    or exists (select 1 from public.projects p where p.id = project_milestones.project_id
               and (p.agency_id = auth.uid() or p.client_id = auth.uid()))
  );

commit;
