-- 001_add_plan.sql
-- Adds plan tracking to users for tiered pricing (solo / studio / whitelabel).
-- Run once in the Supabase SQL editor.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'none';

-- Backfill: anyone currently active was on the old single $49 tier = studio.
UPDATE public.users
SET plan = 'studio'
WHERE subscription_status = 'active' AND plan = 'none';
