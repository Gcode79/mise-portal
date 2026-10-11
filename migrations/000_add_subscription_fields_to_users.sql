-- 000_add_subscription_fields_to_users.sql
-- (ledger version 20260920195409; renamed from the timestamped filename so
--  plain alphabetical order matches true dependency order — 001 depends on
--  the columns created here.)
--
-- RECONSTRUCTION — out-of-band 2026-09-20 apply recovered from
-- supabase_migrations.schema_migrations.statements (version 20260920195409).
--
-- Original SQL was applied directly to the live database and never committed
-- to the local migrations/ folder. This file is the forensic reconstruction
-- from the ledger's stored statements array, written verbatim.

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS subscription_status text DEFAULT 'none';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS stripe_customer_id text UNIQUE;
