-- 033_projects_client_suspended.sql
--
-- Adds client_suspended to public.projects.
--
-- Purpose: lets the owning studio suspend the CLIENT leg of a project
-- without archiving it. While suspended:
--   * the studio keeps full working access (uploads, invoices, contracts),
--   * a client-leg caller (client_email match OR invite member) is denied
--     the portal page, vault file downloads/previews, client actions, and
--     invoice checkout — they see a "suspended, contact your studio" wall.
-- Resume is one click (client_suspended = false); no data is destroyed.
--
-- This migration is idempotent (safe to run whether or not the column
-- already exists):
--   1. Ensure the column exists.
--   2. Default new rows to false.
--   3. Backfill NULL -> false (NULL always meant "not suspended").
--   4. Enforce NOT NULL so the = false filter is exactly correct.

ALTER TABLE public.projects
    ADD COLUMN IF NOT EXISTS client_suspended boolean;

ALTER TABLE public.projects
    ALTER COLUMN client_suspended SET DEFAULT false;

UPDATE public.projects
    SET client_suspended = false
    WHERE client_suspended IS NULL;

ALTER TABLE public.projects
    ALTER COLUMN client_suspended SET NOT NULL;
