-- 043_drive_connections.sql
-- Google Drive OAuth tokens for studio accounts (Mise vault import).
--
-- Grant contract (AGENTS.md): REVOKE ALL -> ENABLE ROW LEVEL SECURITY ->
-- CREATE POLICY -> minimal GRANT.
--
-- Deliberate exception: this table ships with ZERO policies. It holds Google
-- refresh tokens, which grant full Drive access for the connected account. With
-- RLS enabled and no policies, anon/authenticated are denied at the row level;
-- only service_role (server-side, BYPASSRLS) can read or write. Every Drive API
-- call routes through a server endpoint, so no client-side read is ever needed.
-- Connection status for /settings is served from a server load function instead.

create table if not exists public.drive_connections (
	id                   uuid primary key default gen_random_uuid(),
	user_id              uuid not null references auth.users(id) on delete cascade,
	google_account_email text,
	google_account_name  text,
	access_token         text not null,
	refresh_token        text not null,
	token_expires_at     timestamptz,
	scope                text,
	connected_at         timestamptz not null default now(),
	updated_at           timestamptz not null default now(),
	constraint drive_connections_one_per_user unique (user_id)
);

create index if not exists drive_connections_user_id_idx
	on public.drive_connections (user_id);

-- 1. REVOKE ALL from the client-facing roles.
revoke all on table public.drive_connections from anon, authenticated;

-- 2. RLS on, with no policies: implicit deny for anon/authenticated.
alter table public.drive_connections enable row level security;

-- 3. Minimal grants. service_role already holds BYPASSRLS; named explicitly so
--    the intended reader is obvious in \dp output.
grant select, insert, update, delete on table public.drive_connections to service_role;

comment on table public.drive_connections is
	'Google Drive OAuth tokens. service_role only; no RLS policies by design.';