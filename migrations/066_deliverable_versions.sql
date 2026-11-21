-- 066_deliverable_versions.sql
--
-- The versioned deliverable approval loop: a studio sends a vault file
-- for approval, the client reviews the downscaled/watermarked preview
-- (never the locked original) and records ONE decision — approve or
-- request changes — and every version stays on record as a read-only
-- history (version, decider, decision, timestamp).
--
-- Backwards compatibility (the non-destructive contract):
--   * deliverables keeps its legacy shape (id, project_id, title,
--     created_at). The ONE added column, project_file_id, is nullable,
--     so every legacy row keeps working untouched; it only anchors the
--     file lineage for deliverables created by the approval loop.
--   * All version state lives in the NEW deliverable_versions table.
--     Nothing about the legacy deliverable rows (or the legacy
--     approve/unapprove/requestRevision actions that read them) changes.
--   * Approval NEVER releases a file. Unlocking stays payment-driven
--     through project_files.released_at and $lib/vaultRelease.js; this
--     migration does not touch project_files or any release logic.
--
-- Numbering note: 065 is reserved by the Subscriber Pulse staging
-- package (065_subscriber_pulse.sql, prepared on its own branch and
-- never merged into this tree), so the approval loop takes 066.
--
-- Grant contract (engineering standard): REVOKE ALL from
-- public/anon/authenticated -> ENABLE RLS -> policies -> minimal
-- per-role GRANT. Policies follow the deliverables pattern from
-- migration 003: the project's agency OR the project's own client,
-- resolved through public.projects — no cross-tenant access. Writes
-- are narrower than reads: only the agency may INSERT (send), only
-- the client may UPDATE, and only the decision columns at that.

-- ---------------------------------------------------------------------------
-- deliverables: anchor the file lineage (nullable, legacy-safe)
-- ---------------------------------------------------------------------------
alter table public.deliverables
  add column if not exists project_file_id uuid
    references public.project_files(id) on delete set null;

comment on column public.deliverables.project_file_id is
  'The vault file this deliverable presents, set for deliverables created by the approval loop (migration 066). NULL on legacy rows, which predate the lineage link.';

create index if not exists deliverables_project_file_idx
  on public.deliverables (project_file_id)
  where project_file_id is not null;

-- ---------------------------------------------------------------------------
-- deliverable_versions: one row per sent version of a deliverable
-- ---------------------------------------------------------------------------
create table if not exists public.deliverable_versions (
  id uuid primary key default gen_random_uuid(),
  deliverable_id uuid not null
    references public.deliverables(id) on delete cascade,
  -- Denormalized from deliverables.project_id (immutable in practice)
  -- so RLS policies and per-project reads never need a join, matching
  -- the project_messages shape (migration 052).
  project_id uuid not null
    references public.projects(id) on delete cascade,
  -- The vault file this version presents. The client reviews it ONLY
  -- through /vault/[projectId]/preview/[fileId] (downscaled,
  -- watermarked); the raw byte route is never part of this surface.
  project_file_id uuid not null
    references public.project_files(id) on delete cascade,
  version_number integer not null check (version_number > 0),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'changes_requested')),
  -- Who sent it, and when (created_at IS the sent timestamp: the row
  -- is created by the send action and never re-sent).
  sent_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  -- The decision: status carries the decision itself (approved /
  -- changes_requested); decided_by + decided_at record who and when.
  -- All three stay NULL while the version is pending.
  decided_by uuid references public.users(id) on delete set null,
  decided_at timestamptz,
  constraint deliverable_versions_decision_shape check (
    (status = 'pending' and decided_at is null)
    or (status in ('approved', 'changes_requested') and decided_at is not null)
  ),
  constraint deliverable_versions_unique_number
    unique (deliverable_id, version_number)
);

comment on table public.deliverable_versions is
  'Versioned approval records for deliverables (migration 066). A version is born pending; the project client records exactly one decision. Approval never releases the underlying vault file — release stays payment-driven.';

-- The portal's reads: newest versions per project, and the pending set.
create index if not exists deliverable_versions_project_idx
  on public.deliverable_versions (project_id, version_number desc);

create index if not exists deliverable_versions_pending_idx
  on public.deliverable_versions (project_id)
  where status = 'pending';

-- ---------------------------------------------------------------------------
-- Grant contract: revoke -> RLS -> policies -> minimal grants
-- ---------------------------------------------------------------------------
revoke all on public.deliverable_versions from public, anon, authenticated;
alter table public.deliverable_versions enable row level security;

-- SELECT: the project's agency OR the project's own client (003 pattern).
drop policy if exists "agency_client_deliverable_version_select" on public.deliverable_versions;
create policy "agency_client_deliverable_version_select" on public.deliverable_versions
  for select to authenticated
  using (
    exists (
      select 1 from public.projects p
      where p.id = deliverable_versions.project_id
        and (p.agency_id = auth.uid() or p.client_id = auth.uid())
    )
  );

-- INSERT: only the project's agency, and only as themselves.
drop policy if exists "agency_deliverable_version_insert" on public.deliverable_versions;
create policy "agency_deliverable_version_insert" on public.deliverable_versions
  for insert to authenticated
  with check (
    sent_by = auth.uid()
    and exists (
      select 1 from public.projects p
      where p.id = deliverable_versions.project_id
        and p.agency_id = auth.uid()
    )
  );

-- UPDATE: only the project's own client (the decision write). The
-- column grant below narrows this further to the decision columns.
drop policy if exists "client_deliverable_version_update" on public.deliverable_versions;
create policy "client_deliverable_version_update" on public.deliverable_versions
  for update to authenticated
  using (
    exists (
      select 1 from public.projects p
      where p.id = deliverable_versions.project_id
        and p.client_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.projects p
      where p.id = deliverable_versions.project_id
        and p.client_id = auth.uid()
    )
  );

-- No DELETE policy: version history is append-and-decide, never erased
-- by a user-scoped caller (rows leave only via the project cascade).

grant select, insert on public.deliverable_versions to authenticated;
grant update (status, decided_by, decided_at) on public.deliverable_versions to authenticated;
