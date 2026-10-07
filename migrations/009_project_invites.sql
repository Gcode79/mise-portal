-- 009_project_invites.sql
--
-- STATUS: APPLIED 2026-09-29 via Supabase Dashboard SQL editor
-- (Mise-Project). Tables verified live in information_schema.
-- All statements are IF NOT EXISTS — re-runs are safe.
--
-- Magic invite links: the studio generates an unguessable link per project
-- and shares it however they like (text, DM, email, QR). The client opens
-- it, signs in, and joins the project — no email-match required.
--
-- Security contract:
--   * token is 256-bit random (base64url); only the SHA-256 hash is stored.
--   * invites expire (default 14 days) and are revocable.
--   * the pre-auth page reveals only studio + project names — never files,
--     amounts, or other members.
--   * max_uses caps joins (default 5); the accept path increments uses with
--     a guarded UPDATE so concurrent accepts cannot overshoot.
--   * RLS is enabled with no policies: deny-by-default. All access goes
--     through the service_role admin client in server routes, which also
--     enforce the agency-owns-project check in code.

create table if not exists public.project_invites (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects (id) on delete cascade,
	token_hash text not null unique,
	expires_at timestamptz not null,
	revoked_at timestamptz,
	max_uses integer not null default 5,
	uses integer not null default 0,
	created_by uuid references public.users (id) on delete set null,
	created_at timestamptz not null default now()
);

create index if not exists project_invites_project_id_idx
	on public.project_invites (project_id);

create table if not exists public.project_members (
	project_id uuid not null references public.projects (id) on delete cascade,
	user_id uuid not null references public.users (id) on delete cascade,
	email text,
	joined_at timestamptz not null default now(),
	primary key (project_id, user_id)
);

create index if not exists project_members_user_id_idx
	on public.project_members (user_id);

alter table public.project_invites enable row level security;
alter table public.project_members enable row level security;

revoke all on table public.project_invites from PUBLIC, anon, authenticated;
revoke all on table public.project_members from PUBLIC, anon, authenticated;

comment on table public.project_invites is
	'Magic invite links per project. Only token hashes are stored; the raw token exists only in the issued URL.';
comment on table public.project_members is
	'Users who joined a project via an invite link. Checked by canAccessProject() alongside the legacy client_email match.';
