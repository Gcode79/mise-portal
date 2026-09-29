-- 010_project_booking_url.sql
--
-- STATUS: NOT APPLIED. Committed only — needs Joshua's explicit approval
-- before any remote apply (Supabase SQL editor or migration runner).
--
-- Per-project booking link (Calendly / Cal.com URL). The studio pastes it
-- in the workspace settings; the client portal renders a "Book a call"
-- button. Native scheduling is deferred to Phase 2 — this is the
-- least-resistance integration.

alter table public.projects
	add column if not exists booking_url text;

comment on column public.projects.booking_url is
	'Studio booking link (Calendly / Cal.com). Shown to the client as a Book button on their portal.';
