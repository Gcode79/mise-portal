-- 057_feature_flags_seed.sql
--
-- Seeds every feature-flag row the admin toggle expects to exist.
--
-- Bug (found by Joshua, 2026-10-27): the /admin/flags toggle action is
-- UPDATE-only (update feature_flags set enabled where key = ?). A key whose
-- row was never seeded matches zero rows, returns no error, and silently
-- no-ops — the toggle looks broken and the flag can never turn on.
-- gmail_send's row was never seeded, so its toggle never worked.
--
-- This seed is idempotent and state-preserving: INSERT ... ON CONFLICT DO
-- NOTHING creates only the missing rows (enabled = false) and never resets
-- a flag that is already on. ui_mirror is deliberately EXCLUDED — Joshua
-- retired the UI Mirror switch (2026-10-27); its row is removed by the
-- retirement change, not seeded here.

insert into public.feature_flags (key, enabled)
values
    ('mise_partners', false),
    ('whitelabel_launch', false),
    ('drive_import', false),
    ('gmail_send', false),
    ('quickbooks_sync', false),
    ('zapier_api', false)
on conflict (key) do nothing;
