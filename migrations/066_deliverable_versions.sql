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
-- Provenance / application status: this migration was authored only
-- (build session, 2026-11-20); it is absent from main, and no
-- application is known in the environments inspected during the
-- build. The production database itself was NOT inspected (no
-- connection was available), so this file is not proof of
-- production migration status.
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

-- ONE approval lineage per (project, file): the partial UNIQUE index
-- is the database-level guard against the concurrent first-send race
-- — two simultaneous first sends for the same file cannot each
-- create a deliverable; the loser gets a unique violation and the
-- send action re-reads and adopts the winner's row. Legacy rows have
-- project_file_id NULL and sit outside the partial index, untouched.
create unique index if not exists deliverables_project_file_unique
  on public.deliverables (project_id, project_file_id)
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

-- ---------------------------------------------------------------------------
-- Decision enforcement at the database boundary (triggers)
-- ---------------------------------------------------------------------------
-- RLS policies decide WHO may touch a row; these triggers decide WHAT
-- a write may look like, on every write path — direct authenticated
-- access and the service-role-backed server actions alike:
--   * a version is born pending, with no decision metadata (no
--     pre-decided inserts);
--   * the deliverable, the project, and the vault file of a version
--     must all belong to the same project, and the deliverable's
--     lineage anchor (when set) must be the version's file;
--   * a recorded decision is final: once a version leaves 'pending'
--     it cannot be changed, reset, or re-dated, and the lineage/send
--     fields are immutable from birth;
--   * the only permitted update records the one decision, with both
--     decider and timestamp present;
--   * ONE system exception: the sent_by / decided_by foreign keys are
--     ON DELETE SET NULL (the schema-wide convention for user
--     references), so deleting a users row makes Postgres null those
--     columns itself. The update trigger recognises exactly that
--     action — every other column identical (primary key included),
--     each changed reference moving to NULL, and the referenced user
--     actually gone — and lets it through, so a sender's or decider's
--     account can be deleted while their versions, decisions, and
--     timestamps survive intact. A hand-issued update that merely
--     nulls a reference whose user still exists is NOT that action
--     and falls through to the full rules below.
--   * The exception is additionally confined to the execution roles
--     whose view of public.users is complete, read from
--     current_user inside the trigger (never auth.uid(), never
--     session_user, never a claim or form value). Verified
--     mechanics: during a foreign-key cleanup, current_user inside
--     this trigger is the owner of the referencing table —
--     'postgres' in every environment this codebase produces
--     (migrations and dashboard administration run as postgres) —
--     no matter which role issued the DELETE (a service_role
--     statement, direct or via a PostgREST authenticator session,
--     still observes 'postgres' here; only session_user varies).
--     A direct hand-issued update instead observes its issuer.
--     The allowlist is therefore exactly the roles with complete
--     users visibility in either context: 'postgres' (owner /
--     superuser; RLS never hides a row from it here) and
--     'service_role' (BYPASSRLS; the role server-side code issues
--     direct updates under, and the would-be owner if migrations
--     were ever run under it). For both, the "user gone" checks
--     are truthful. Every other caller — notably 'authenticated',
--     whose users visibility is whatever the users policies happen
--     to show — falls through to the full rules even when RLS
--     hides the referenced user from them: an invisible user is
--     not a deleted user. The confinement is fail-closed: a future
--     deletion path whose cleanup would run under any other role
--     gets the immutability rejection (a loud failure), never a
--     silent cleanup, and extending the list requires the same
--     complete-visibility proof for the added role.
--
-- Identity model: a user-scoped caller (authenticated role) carries
-- a JWT, so auth.uid() IS the caller and the trigger binds sent_by
-- (on insert) and decided_by (on update) to it — a user-scoped
-- caller cannot forge either. The portal's server actions write
-- through the service role, where auth.uid() is NULL: shape,
-- one-time transition, immutability, and cross-reference consistency
-- still apply there, but identity binding is the application layer's
-- job — the actions take sent_by / decided_by from the server-side
-- session identity (locals.user.id) after the entitlement chain,
-- never from form input.

create or replace function public.enforce_deliverable_version_rules()
returns trigger
language plpgsql
as $$
declare
  d_project_id uuid;
  d_file_id uuid;
  f_project_id uuid;
begin
  if TG_OP = 'INSERT' then
    -- Born pending, no decision metadata: no pre-decided rows.
    if NEW.status <> 'pending' or NEW.decided_by is not null or NEW.decided_at is not null then
      raise exception 'deliverable_versions rows must be inserted as pending with no decision recorded';
    end if;
    -- A user-scoped sender can only send as themselves.
    if auth.uid() is not null and NEW.sent_by is distinct from auth.uid() then
      raise exception 'sent_by must be the calling user';
    end if;
  elsif TG_OP = 'UPDATE' then
    -- FK ON DELETE SET NULL exception (see the section header): the
    -- update is Postgres nulling user references for a users row
    -- that has actually been deleted. The executing role must be
    -- one whose users visibility is complete (current_user, read
    -- here inside the trigger — the role the FK action actually
    -- runs under, which is not necessarily the role that issued the
    -- DELETE at the session level). Every non-reference column
    -- must be identical, primary key included, each reference may
    -- only stay identical or move to NULL with its user gone, and
    -- at least one reference must actually change — a no-op or a
    -- hand-issued nulling of a live user's reference does not
    -- qualify and falls through.
    if current_user in ('postgres', 'service_role')
       and NEW.id is not distinct from OLD.id
       and NEW.status is not distinct from OLD.status
       and NEW.decided_at is not distinct from OLD.decided_at
       and NEW.deliverable_id is not distinct from OLD.deliverable_id
       and NEW.project_id is not distinct from OLD.project_id
       and NEW.project_file_id is not distinct from OLD.project_file_id
       and NEW.version_number is not distinct from OLD.version_number
       and NEW.created_at is not distinct from OLD.created_at
       and (NEW.sent_by is not distinct from OLD.sent_by
            or (NEW.sent_by is null and OLD.sent_by is not null
                and not exists (select 1 from public.users u where u.id = OLD.sent_by)))
       and (NEW.decided_by is not distinct from OLD.decided_by
            or (NEW.decided_by is null and OLD.decided_by is not null
                and not exists (select 1 from public.users u where u.id = OLD.decided_by)))
       and (NEW.sent_by is distinct from OLD.sent_by
            or NEW.decided_by is distinct from OLD.decided_by)
    then
      return NEW;
    end if;
    -- A recorded decision can never be changed, reset, or re-dated.
    if OLD.status <> 'pending' then
      raise exception 'a decided deliverable version cannot be changed';
    end if;
    -- Lineage and send record are immutable (primary key included).
    if NEW.id is distinct from OLD.id
       or NEW.deliverable_id is distinct from OLD.deliverable_id
       or NEW.project_id is distinct from OLD.project_id
       or NEW.project_file_id is distinct from OLD.project_file_id
       or NEW.version_number is distinct from OLD.version_number
       or NEW.sent_by is distinct from OLD.sent_by
       or NEW.created_at is distinct from OLD.created_at then
      raise exception 'deliverable version lineage fields are immutable';
    end if;
    -- The only permitted update is recording the one decision.
    if NEW.status not in ('approved', 'changes_requested')
       or NEW.decided_by is null or NEW.decided_at is null then
      raise exception 'the only permitted update records a decision (approved or changes_requested, with decider and timestamp)';
    end if;
    -- A user-scoped decider can only record themselves.
    if auth.uid() is not null and NEW.decided_by is distinct from auth.uid() then
      raise exception 'decided_by must be the calling user';
    end if;
  end if;

  -- Cross-reference consistency: the version's deliverable and vault
  -- file must belong to the version's own project, and the
  -- deliverable's lineage anchor (when set) must be the version's
  -- file. A missing referenced row fails closed (NULL <> project).
  select project_id, project_file_id into d_project_id, d_file_id
    from public.deliverables where id = NEW.deliverable_id;
  if d_project_id is distinct from NEW.project_id then
    raise exception 'deliverable does not belong to the version project';
  end if;
  if d_file_id is not null and d_file_id is distinct from NEW.project_file_id then
    raise exception 'deliverable lineage file does not match the version file';
  end if;
  select project_id into f_project_id
    from public.project_files where id = NEW.project_file_id;
  if f_project_id is distinct from NEW.project_id then
    raise exception 'project file does not belong to the version project';
  end if;

  return NEW;
end;
$$;

drop trigger if exists deliverable_versions_insert_rules on public.deliverable_versions;
create trigger deliverable_versions_insert_rules
  before insert on public.deliverable_versions
  for each row execute function public.enforce_deliverable_version_rules();

drop trigger if exists deliverable_versions_update_rules on public.deliverable_versions;
create trigger deliverable_versions_update_rules
  before update on public.deliverable_versions
  for each row execute function public.enforce_deliverable_version_rules();

-- ============================================================
-- Legacy compatibility (production-shaped deliverables)
-- ============================================================
-- Production's deliverables table carries columns no migration
-- in this chain creates — file_url (text NOT NULL, no default),
-- status (text, DEFAULT 'pending_approval'), is_final_brand_asset
-- — added out-of-band in the project's earlier tooling era and
-- confirmed by a read-only production inventory on 2026-11-20.
-- Against that shape the loop breaks twice: its deliverable
-- insert omits file_url and would violate the NOT NULL, and the
-- status default would stamp loop rows 'pending_approval' — the
-- exact state the legacy project-page panel reads, behind a
-- second, divergent approve surface. This section makes the
-- project_file_id boundary structural, only where those columns
-- exist; on the chain-built schema (neither column present) it
-- is a no-op. Nothing is backfilled and no legacy row's behavior
-- changes: unanchored rows keep file_url required and keep the
-- status default, and anchored rows are simply outside the
-- legacy state space.

do $$
begin
  -- file_url stays required for legacy (unanchored) rows, and
  -- only for them: relax the blanket NOT NULL and re-impose the
  -- same requirement as a conditional check, so a loop-managed
  -- insert — which has no file URL; its file lives in
  -- project_files — succeeds, and an unanchored insert without
  -- one fails exactly as it does today.
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'deliverables'
      and column_name = 'file_url'
  ) then
    alter table public.deliverables
      alter column file_url drop not null;
    if not exists (
      select 1 from pg_constraint
      where conname = 'deliverables_file_url_required_unless_anchored'
        and conrelid = 'public.deliverables'::regclass
    ) then
      alter table public.deliverables
        add constraint deliverables_file_url_required_unless_anchored
        check (project_file_id is not null or file_url is not null);
    end if;
  end if;

  -- An anchored row never carries a legacy status: whatever a
  -- write supplies — or the column default would stamp — is
  -- nulled before the row lands, so no reader of the legacy
  -- status, filtered or not, can ever see a loop-managed row as
  -- pending approval. Unanchored rows are untouched: their
  -- default and their approve/unapprove flow behave as today.
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'deliverables'
      and column_name = 'status'
  ) then
    execute $fn$
      create or replace function public.enforce_deliverable_legacy_boundary()
      returns trigger
      language plpgsql
      as $body$
      begin
        if new.project_file_id is not null then
          new.status := null;
        end if;
        return new;
      end;
      $body$
    $fn$;
    drop trigger if exists deliverables_legacy_boundary on public.deliverables;
    create trigger deliverables_legacy_boundary
      before insert or update on public.deliverables
      for each row execute function public.enforce_deliverable_legacy_boundary();
  end if;
end $$;
