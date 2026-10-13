-- 055_ui_mirror_flag.sql
-- Seeds the UI mirror (Phase 1) feature flag, default OFF. The mirror
-- reskins authenticated surfaces to the demo structure (sidebar shell,
-- workspace tab row, centered pop-out panels, status pills) in the existing
-- palette. New capability ships behind a flag; going live is a row flip in
-- /admin/flags, not a deploy.
--
-- No grants needed: this only touches rows in the existing feature_flags
-- table, whose RLS and grants are unchanged by this migration.

insert into public.feature_flags (key, enabled)
values ('ui_mirror', false)
on conflict (key) do nothing;
