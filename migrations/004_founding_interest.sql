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
-- !! NOT APPLIED. This file is committed but deliberately NOT run against the
-- !! remote database — remote apply needs the owner's explicit approval.
-- !! Until it is applied, the endpoint returns 500 on insert ("relation
-- !! public.founding_interest does not exist") and the form shows its error
-- !! message. Apply before, or immediately after, deploying the landing page.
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
