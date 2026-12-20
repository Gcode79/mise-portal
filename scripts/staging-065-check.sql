-- Run only in the verified staging SQL editor, before and after tracked migration.
-- Aggregate checks, with no account or provider identifiers in the results.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
WITH expected(column_name, udt_name) AS (
  VALUES ('canceled_at','timestamptz'), ('stripe_subscription_id','text')
), fields AS (
  SELECT COUNT(c.column_name) AS present,
         COUNT(*) FILTER (WHERE c.udt_name = e.udt_name AND c.is_nullable = 'YES'
           AND c.column_default IS NULL AND c.is_generated = 'NEVER') AS compatible
  FROM expected e LEFT JOIN information_schema.columns c
    ON c.table_schema = 'public' AND c.table_name = 'users' AND c.column_name = e.column_name
), ledger AS (
  SELECT count(*) AS recorded FROM supabase_migrations.schema_migrations
  WHERE version = '065' OR name IN ('065_users_cancellation_guard','users_cancellation_guard')
)
SELECT CASE WHEN present = 0 AND recorded = 0 THEN 'pending'
            WHEN compatible = 2 AND recorded = 1 THEN 'applied'
            ELSE 'STOP: migration drift' END AS migration_065
FROM fields CROSS JOIN ledger;

WITH states AS (
  SELECT stripe_customer_id, subscription_status,
    to_jsonb(u)->>'stripe_subscription_id' AS sub,
    to_jsonb(u)->>'canceled_at' AS stamp FROM public.users u
)
SELECT COUNT(*) AS accounts, COUNT(stripe_customer_id) AS linked,
  COUNT(stripe_customer_id) - COUNT(DISTINCT stripe_customer_id) AS duplicate_links,
  COUNT(*) FILTER (WHERE stripe_customer_id IS NOT NULL AND sub IS NULL) AS missing_subscription,
  COUNT(*) FILTER (WHERE subscription_status = 'canceled' AND stamp IS NULL) AS missing_stamp,
  COUNT(*) FILTER (WHERE stamp IS NOT NULL AND subscription_status IS DISTINCT FROM 'canceled') AS inconsistent_stamp
FROM states;
ROLLBACK;
