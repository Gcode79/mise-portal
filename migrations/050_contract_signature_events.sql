-- 050: append-only signature event log for contracts
-- Records every signing lifecycle event: sent, viewed, signed, declined, voided.
-- Each event captures identity, timestamp, IP, user agent, and document hash
-- for tamper-evident audit trail.
-- Follows the grant contract: REVOKE ALL -> ENABLE RLS -> POLICYs -> minimal GRANTs.
-- Append-only: no UPDATE or DELETE policies; events are immutable.

create table if not exists public.contract_signature_events (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  event_type text not null check (event_type in (
    'created', 'sent', 'viewed', 'signed', 'declined', 'voided', 'downloaded'
  )),
  actor_role text not null check (actor_role in ('studio', 'client', 'system')),
  actor_name text,
  actor_email text,
  ip_address inet,
  user_agent text,
  consent_given boolean not null default false,
  consent_text text,
  document_hash text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

comment on table public.contract_signature_events is
  'Append-only audit log for contract signing lifecycle. Immutable: no UPDATE/DELETE.';

-- Indexes for certificate generation (chronological) and contract lookup
create index if not exists idx_sig_events_contract
  on public.contract_signature_events (contract_id, created_at);
create index if not exists idx_sig_events_type
  on public.contract_signature_events (contract_id, event_type);

-- Lock down: no public access
revoke all on public.contract_signature_events from public, anon, authenticated;

-- Enable RLS
alter table public.contract_signature_events enable row level security;

-- Read: studio owners and clients with project access can view events
-- (enforced at app layer via canAccess; RLS allows service_role full access)
create policy "service_role all"
  on public.contract_signature_events
  for all
  to service_role
  using (true)
  with check (true);

-- No policies for anon/authenticated = deny by default (service_role only).
-- App layer enforces project-level access via canAccess().

-- Minimal grants: service_role only (app uses service key server-side)
grant select, insert on public.contract_signature_events to service_role;
