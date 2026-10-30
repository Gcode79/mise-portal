-- 060_support_access.sql
--
-- Ruling 2 + Architecture Addendum (Joshua, 2026-10-29): studio-visible
-- support access. Three pieces of data:
--
-- 1. users.allow_support_access — the studio's opt-in toggle. Default
--    FALSE for every studio, existing and new (B2): support access is
--    granted by the studio, never assumed. Signup does not write the
--    column, so the default is the enforcement.
-- 2. support_sessions — one row per support session. Creating a row is
--    the audit event AND the key: the route guard (canAccessProject)
--    renders a studio's project to an admin only while a live row
--    (not ended, not expired) exists for that (admin, agency) pair.
--    The studio reads its own rows back in /settings as the Support
--    Access Log — the operator cannot snoop silently.
-- 3. admin_actions — the W2-4b audit log: admin mutations on admin
--    surfaces (flag flips, partner payouts, account delete/restore/
--    purge, project provisioning, reconcile runs). Support sessions
--    are NOT duplicated here; they have their own table above.
--
-- Both new tables follow the house pattern for server-only data
-- (drive_connections, project_invites): RLS enabled with no policies
-- and all privileges revoked from the client-facing roles — every
-- read and write goes through the service_role admin client in
-- server code that has already decided entitlement.

alter table public.users
	add column if not exists allow_support_access boolean not null default false;

create table if not exists public.support_sessions (
	id            uuid primary key default gen_random_uuid(),
	agency_id     uuid not null,
	admin_user_id uuid not null,
	reason        text not null,
	started_at    timestamptz not null default now(),
	expires_at    timestamptz not null,
	ended_at      timestamptz
);

create index if not exists support_sessions_agency_idx
	on public.support_sessions (agency_id, started_at desc);

create index if not exists support_sessions_admin_idx
	on public.support_sessions (admin_user_id, started_at desc);

revoke all on table public.support_sessions from anon, authenticated;
alter table public.support_sessions enable row level security;

create table if not exists public.admin_actions (
	id            uuid primary key default gen_random_uuid(),
	admin_user_id uuid not null,
	action        text not null,
	target        text,
	created_at    timestamptz not null default now()
);

create index if not exists admin_actions_created_idx
	on public.admin_actions (created_at desc);

revoke all on table public.admin_actions from anon, authenticated;
alter table public.admin_actions enable row level security;
