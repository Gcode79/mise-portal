-- 065_users_cancellation_guard.sql
--
-- F-1/F-2 fix (2026-12-16): the Stripe webhook's
-- customer.subscription.updated and invoice.payment_failed branches
-- sync the users row by stripe_customer_id with no ordering guard,
-- so a stale pre-deletion event of either type delivered AFTER
-- customer.subscription.deleted resurrects paid access (updated:
-- status flips back to active; payment_failed: past_due + a fresh
-- grace clock + dunning re-entry). Ordering an event against a
-- cancellation needs two facts the row did not store: WHICH
-- subscription was canceled and WHEN it was canceled.
--
--   canceled_at           stamped by the subscription.deleted
--                         branch from the event's own `created`
--                         timestamp; cleared when a genuinely new
--                         subscription supersedes the cancellation.
--   stripe_subscription_id the subscription the row's state
--                         currently belongs to; maintained by the
--                         subscription sync branches and stamped
--                         at cancellation.
--
-- Both nullable: a row that has never canceled keeps NULLs and the
-- ordering guard is inert for it. No other schema change.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS canceled_at timestamptz;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text;
