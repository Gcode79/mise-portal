-- 064_client_intake.sql
--
-- Wave 3, Ruling 4 (2026-10-29): Client Intake is a core feature for
-- every studio. A per-project toggle opens a write-only, no-login
-- drop zone on /project/[id]: guests upload files the studio can
-- see; guests cannot list, read, download, or delete anything.
--
--   projects.intake_enabled     the toggle (default OFF)
--   project_files.is_intake     marks guest-drop rows. They live in
--                               project_files with is_vault = false,
--                               so studioUsage() counts their bytes
--                               against the studio's tier cap with no
--                               new accounting (B5), and the
--                               migration-015 storage-cap trigger
--                               backstops every insert atomically.
--   project_files.uploaded_by   DROP NOT NULL: a guest has no user
--                               row; intake rows record NULL here
--                               and are identified by is_intake.
--
-- Grant contract note: this migration creates NO new relations —
-- it alters two existing tables, whose RLS posture and grants are
-- unchanged by design. The drop zone is enforced in application
-- code (hooks exemption + load/action gates), not in new policies.

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS intake_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.project_files
  ADD COLUMN IF NOT EXISTS is_intake boolean NOT NULL DEFAULT false;

ALTER TABLE public.project_files
  ALTER COLUMN uploaded_by DROP NOT NULL;

CREATE INDEX IF NOT EXISTS project_files_intake_idx
  ON public.project_files (project_id, is_intake);
