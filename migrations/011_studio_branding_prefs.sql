-- 011_studio_branding_prefs.sql
--
-- STATUS: APPLIED 2026-09-29 via Supabase Dashboard SQL editor
-- (Mise-Project). Columns verified live in information_schema.
-- ADD COLUMN IF NOT EXISTS — re-runs are safe.
--
-- Studio identity + white-label + a real preference, all on public.users:
--   studio_name         display name shown on client portals
--   hide_mise_branding  White-Label plan feature: hides "Powered by Mise"
--                       on client screens. Enforced server-side — the toggle
--                       only takes effect when users.plan = 'whitelabel'.
--   pref_media_lightbox real preference for the vault media lightbox.

alter table public.users
	add column if not exists studio_name text,
	add column if not exists hide_mise_branding boolean not null default false,
	add column if not exists pref_media_lightbox boolean not null default true;

comment on column public.users.studio_name is
	'Studio display name shown on client portals.';
comment on column public.users.hide_mise_branding is
	'White-Label plan only: hide Mise branding on client screens.';
comment on column public.users.pref_media_lightbox is
	'Studio preference: enable the vault media lightbox.';
