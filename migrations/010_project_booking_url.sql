-- 010_project_booking_url.sql
--
-- STATUS: APPLIED 2026-09-29 via Supabase Dashboard SQL editor
-- (Mise-Project). Column verified live in information_schema.
-- ADD COLUMN IF NOT EXISTS — re-runs are safe.
--
-- Per-project booking link (Calendly / Cal.com URL). The studio pastes it
-- in the workspace settings; the client portal renders a "Book a call"
-- button. Native scheduling is deferred to Phase 2 — this is the
-- least-resistance integration.

alter table public.projects
	add column if not exists booking_url text;

comment on column public.projects.booking_url is
	'Studio booking link (Calendly / Cal.com). Shown to the client as a Book button on their portal.';
