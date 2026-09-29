-- 013_subscription_past_due_since.sql
-- Tracks when a studio's subscription went past_due so the grace period can
-- be enforced. Written by the invoice.payment_failed webhook handler.
-- Apply in the Supabase SQL editor (remote apply needs explicit approval).

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS subscription_past_due_since timestamptz;
