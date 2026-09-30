-- 016_projects_is_archived.sql
--
-- Adds is_archived to public.projects with a clean, honest definition.
--
-- CORRECTION (2026-09-30, verified live before apply): the column did NOT
-- exist in production at all — information_schema returned zero rows for it
-- and any query referencing it failed with 42703 (undefined_column). The
-- earlier theory of a "raw-SQL column without default/backfill" was wrong;
-- the archiveWorkspace 500 was caused by a genuinely missing column.
--
-- This migration is idempotent (safe to run whether or not the column
-- already exists):
--   1. Ensure the column exists.
--   2. Default new rows to false.
--   3. Backfill NULL -> false (NULL always meant "not archived").
--   4. Enforce NOT NULL so the = false filter is exactly correct.

ALTER TABLE public.projects
    ADD COLUMN IF NOT EXISTS is_archived boolean;

ALTER TABLE public.projects
    ALTER COLUMN is_archived SET DEFAULT false;

UPDATE public.projects
    SET is_archived = false
    WHERE is_archived IS NULL;

ALTER TABLE public.projects
    ALTER COLUMN is_archived SET NOT NULL;
