-- 016_projects_is_archived.sql
--
-- The is_archived column was added to production as raw SQL (outside the
-- migration chain) to fix a 500 on the dashboard overview. But it was added
-- without a default or backfill, so every row reads NULL — and the overview's
-- `.eq('is_archived', false)` filter silently hides ALL projects ("Create
-- your first project" on a studio that has projects).
--
-- This migration makes the column honest and idempotent (safe to run whether
-- or not the raw-SQL column already exists):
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
