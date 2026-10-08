-- 047_zapier_api.sql
-- Zapier integration: OAuth2 provider (so Zapier can auth as the studio),
-- bearer tokens for API calls, and the feature flag.
--
-- Same posture as 043/045/046: RLS on, ZERO policies, no grants to
-- anon/authenticated, service_role only. These rows authenticate a third party
-- to a studio's financial data — the tightest of the four.
--
-- NOT YET APPLIED. Awaiting Joshua's approval.

-- Registered Zapier client ids. Zapier is the OAuth CLIENT; Mise is the
-- authorization server. We cannot verify a client secret (Zapier holds it and
-- never sends it), so the authorize endpoint validates the presented
-- client_id against this allowlist instead. Seeding is left to Joshua after the
-- app is created on Zapier's platform — the client_id is not knowable here.
create table if not exists public.zapier_clients (
	client_id     text primary key,
	app_slug      text,
	display_name  text,
	active        boolean not null default true,
	redirect_uris text[] not null default '{}',
	created_at    timestamptz not null default now()
);

revoke all on table public.zapier_clients from anon, authenticated;
alter table public.zapier_clients enable row level security;
grant select on table public.zapier_clients to service_role;
comment on table public.zapier_clients is
	'Registered Zapier OAuth client ids. service_role only; no RLS policies by design.';

-- One bearer token per studio. The RAW token is never stored: Zapier holds it,
-- and we keep only a SHA-256 hash to look it up, so a database dump cannot be
-- replayed against the API.
create table if not exists public.zapier_connections (
	id           uuid primary key default gen_random_uuid(),
	agency_id    uuid not null references auth.users(id) on delete cascade,
	client_id    text not null,
	token_hash   text not null unique,
	scopes       text not null default 'read',
	studio_email text,
	created_at   timestamptz not null default now(),
	last_used_at timestamptz,
	revoked_at   timestamptz,
	constraint zapier_connections_one_per_agency unique (agency_id)
);

create index if not exists zapier_connections_token_idx
	on public.zapier_connections (token_hash);

revoke all on table public.zapier_connections from anon, authenticated;
alter table public.zapier_connections enable row level security;
grant select, insert, update, delete on table public.zapier_connections to service_role;
comment on table public.zapier_connections is
	'Zapier bearer tokens (hashed). service_role only; no RLS policies by design.';

-- Short-lived authorization codes for the OAuth code exchange.
create table if not exists public.zapier_oauth_codes (
	code_hash    text primary key,
	agency_id    uuid not null references auth.users(id) on delete cascade,
	client_id    text not null,
	redirect_uri text not null,
	scopes       text not null,
	expires_at   timestamptz not null,
	used_at      timestamptz
);

revoke all on table public.zapier_oauth_codes from anon, authenticated;
alter table public.zapier_oauth_codes enable row level security;
grant select, insert, update, delete on table public.zapier_oauth_codes to service_role;
comment on table public.zapier_oauth_codes is
	'Zapier OAuth authorization codes (hashed). service_role only; no RLS policies by design.';

-- Feature flag: new capability ships off. Flip in /admin/flags, no deploy.
insert into public.feature_flags (key, enabled)
values ('zapier_api', false)
on conflict (key) do nothing;