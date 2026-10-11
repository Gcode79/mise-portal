-- 20260920195409_add_subscription_fields_to_users.sql
--
-- RECONSTRUCTION — out-of-band 2026-09-20 apply recovered from
-- supabase_migrations.schema_migrations.statements (version 20260920195409).
--
-- Original SQL was applied directly to the live database and never committed
-- to the local migrations/ folder. This file is the forensic reconstruction
-- from the ledger's stored statements array, written verbatim.
--
-- NOTE (2026-10-11): This file was briefly renamed to 000_ prefix in PR #37,
-- which broke dependency order (it ran before public.users existed). Restored
-- to timestamped name so it sorts chronologically. The CI shadow-apply provides
-- a public.users polyfill for the base table all migrations assume.

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS subscription_status text DEFAULT 'none';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS stripe_customer_id text UNIQUE;
