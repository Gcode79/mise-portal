-- 045_gmail_connections.sql
-- Google OAuth tokens for studio Gmail sending, plus the feature flag.
--
-- Same shape and same posture as migration 043 (drive_connections): RLS on,
-- ZERO policies, no grants to anon/authenticated. These are bearer tokens for
-- the studio's mailbox — a refresh token here can SEND mail as the studio.
-- Only service_role (server-side, BYPASSRLS) may read or write them.
--
-- Deliberately a SEPARATE table rather than a provider column on
-- drive_connections: that table already has a UNIQUE(user_id) constraint
-- meaning one Drive connection per account. Adding Gmail there would collide
-- with Drive on the same row.

create table if not exists public.gmail_connections (
	id                   uuid primary key default gen_random_uuid(),
	user_id              uuid not null references auth.users(id) on delete cascade,
	google_account_email text not null,
	google_account_name  text,
	access_token         text not null,
	refresh_token        text not null,
	token_expires_at     timestamptz,
	scope                text,
	connected_at         timestamptz not null default now(),
	updated_at           timestamptz not null default now(),
	constraint gmail_connections_one_per_user unique (user_id)
);

create index if not exists gmail_connections_user_id_idx
	on public.gmail_connections (user_id);

-- 1. REVOKE ALL from the client-facing roles.
revoke all on table public.gmail_connections from anon, authenticated;

-- 2. RLS on, no policies: implicit deny for anon/authenticated.
alter table public.gmail_connections enable row level security;

-- 3. Minimal grants.
grant select, insert, update, delete on table public.gmail_connections to service_role;

comment on table public.gmail_connections is
	'Google OAuth tokens for Gmail sending. service_role only; no RLS policies by design.';

-- Feature flag: new capability ships off. Flip in /admin/flags, no deploy.
insert into public.feature_flags (key, enabled)
values ('gmail_send', false)
on conflict (key) do nothing;