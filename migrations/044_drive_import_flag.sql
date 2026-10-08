-- 044_drive_import_flag.sql
-- Seeds the Google Drive import feature flag, default OFF. New capability
-- ships behind a flag; going live is a row flip in /admin/flags, not a deploy.
--
-- No grants needed: this only touches rows in the existing feature_flags
-- table, whose RLS and grants are unchanged by this migration.

insert into public.feature_flags (key, enabled)
values ('drive_import', false)
on conflict (key) do nothing;