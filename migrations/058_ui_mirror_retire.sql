-- 058_ui_mirror_retire.sql
-- Retires the ui_mirror feature flag (Joshua, 2026-10-27: "the UI Mirror
-- switch should not be an option — UI is locked in"). The workspace UI is
-- unconditional in code; this deletes the row seeded by migration 055 so
-- the admin flags list carries only live switches.
--
-- No grants needed: this only touches rows in the existing feature_flags
-- table, whose RLS and grants are unchanged by this migration.

delete from public.feature_flags where key = 'ui_mirror';
