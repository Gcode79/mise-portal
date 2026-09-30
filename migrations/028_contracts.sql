-- 028_contracts.sql
--
-- Contracts + e-signature (v1): project-scoped agreements the client signs in
-- the portal. Tight v1: no redlining/negotiation, no multiple signers, no
-- third-party e-sign integration, no PDF generation (the signed view is
-- printable in the browser).
--
-- Tamper-evidence: signing stores a sha256 over the canonical signing string
-- (contract id + frozen body + signer + timestamp). verifyContract() recomputes
-- it; any post-sign edit to the body is detectable. Signed contracts are
-- immutable at the app layer (updates rejected when status = 'signed').
-- Threat model, stated honestly: the hash detects app-level and accidental
-- edits, not a malicious database writer (who could recompute it). HMAC with
-- a server-side secret is the v2 hardening.

create table if not exists public.contracts (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null,
  body text not null,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'signed', 'void')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  signed_at timestamptz,
  voided_at timestamptz,
  signer_name text,
  signer_email text,
  signature_hash text,
  signed_ip text,
  signed_user_agent text
);

comment on table public.contracts is
  'Project-scoped agreements. The client signs in the portal; the signature hash provides tamper-evidence over the frozen body.';
comment on column public.contracts.signature_hash is
  'sha256 hex of the canonical signing string (id + body + signer + timestamp). Recomputed by verifyContract().';

alter table public.contracts enable row level security;

-- Project contract lookup.
create index if not exists contracts_project_idx
  on public.contracts (project_id);
