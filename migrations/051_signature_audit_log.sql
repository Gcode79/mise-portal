-- 051: signature_audit_log — immutable audit trail for e-signatures
-- Fields per spec: id, project_id, user_id, ip_address, user_agent,
-- consent_timestamp, document_hash.
-- RLS: INSERT-only by authenticated clients, SELECT-only by studio owners.
-- No UPDATE, no DELETE policies = immutable at the database level.
-- Follows the grant contract: REVOKE ALL -> ENABLE RLS -> POLICYs -> minimal GRANTs.

create table if not exists public.signature_audit_log (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  ip_address inet,
  user_agent text,
  consent_timestamp timestamptz not null default now(),
  document_hash text not null,
  created_at timestamptz not null default now()
);

comment on table public.signature_audit_log is
  'Immutable e-signature audit log. INSERT by authenticated clients, SELECT by studio owners. No UPDATE/DELETE.';

create index if not exists idx_sig_audit_project
  on public.signature_audit_log (project_id, created_at);
create index if not exists idx_sig_audit_user
  on public.signature_audit_log (user_id);

-- Lock down
revoke all on public.signature_audit_log from public, anon, authenticated;
alter table public.signature_audit_log enable row level security;

-- INSERT: authenticated clients can log their own signatures.
-- The user_id must match the authenticated user (prevents spoofing).
create policy "clients insert own signatures"
  on public.signature_audit_log
  for insert
  to authenticated
  with check (auth.uid() = user_id);

-- SELECT: studio owners can view audit logs for their projects.
-- Checks project ownership via agency_id.
create policy "studio owners select project logs"
  on public.signature_audit_log
  for select
  to authenticated
  using (
    exists (
      select 1 from public.projects p
      where p.id = signature_audit_log.project_id
      and p.agency_id = auth.uid()
    )
  );

-- Service role bypasses RLS (server-side operations)
-- No UPDATE or DELETE policies = immutable.

grant insert on public.signature_audit_log to authenticated;
grant select on public.signature_audit_log to authenticated;
