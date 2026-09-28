-- 004_founding_interest.sql — 2026-09-26
--
-- Lead capture for the founding-cohort band on the landing page, written by
-- POST /api/founding-interest (src/routes/api/founding-interest/+server.js).
--
-- Columns follow the spec: name text, email text, created_at timestamptz
-- default now(). An identity primary key is added so the table matches the
-- convention used by every other public table (deliverables, project_files,
-- project_activities, project_milestones all carry an id). It is additive —
-- the three specified columns are unchanged.
--
-- RLS: enabled with NO policies, so anon and authenticated are denied
-- outright. This mirrors pending_agency_grants (migrations/002_multitenant.sql)
-- and is deliberate: the capture endpoint is anonymous and inserts through
-- getAdminClient() (service_role), which bypasses RLS. Nothing here is meant
-- to be readable or writable from a client.
--
-- A surrogate id rather than a unique constraint on email: the spec calls for
-- a plain insert, and repeat submissions from the same address should not
-- error out. No UNIQUE on email.
--
-- APPLIED 2026-09-27 against the remote database, with the owner's explicit
-- approval. Applied via the Supabase MCP (the CLI is not linked to the
-- project, and `supabase migration list --remote` does not exist — the flag
-- is `--linked`; linking would require a database password). Recorded as
-- version 004_founding_interest in supabase_migrations.schema_migrations.
--
-- Post-apply verification, all confirmed:
--   table exists ............ yes
--   columns ................. id bigint identity PK, name text NOT NULL,
--                             email text NOT NULL, created_at timestamptz
--                             NOT NULL default now()
--   RLS enabled ............. true
--   policies ................ 0 (deny-all, as intended)
--   service_role grant ...... INSERT, SELECT, UPDATE, DELETE all granted
--   anon / authenticated ... revoked at the grant level as well as blocked
--                             by RLS — has_table_privilege false for both
--
-- Idempotent: safe to re-run.
--
-- Verify after applying:
--   SELECT * FROM pg_policies WHERE tablename = 'founding_interest';  -- expect 0 rows
--   \d public.founding_interest
-- =============================================================================

begin;

create table if not exists public.founding_interest (
	id bigint generated always as identity primary key,
	name text not null,
	email text not null,
	created_at timestamptz not null default now()
);

create index if not exists founding_interest_created_at_idx
	on public.founding_interest (created_at desc);

-- Deny-all to anon and authenticated. service_role bypasses RLS entirely.
alter table public.founding_interest enable row level security;
revoke all on public.founding_interest from anon, authenticated;
grant all on public.founding_interest to service_role;

commit;
