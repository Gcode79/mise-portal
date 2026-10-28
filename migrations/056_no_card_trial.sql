-- 056_no_card_trial.sql
-- No-card trial test (CEO decision 2026-10-25): a signup variant behind
-- the no_card_trial flag — Studio-tier access for a 7-day local trial,
-- no card collected; the card is asked at conversion (the existing
-- Settings -> Billing checkout, which grants no second trial).
--
-- trial_ends_at marks a LOCAL trial. Stripe-managed trials leave it NULL
-- (Stripe owns their end via webhook status flips); the subscription
-- policy enforces the local end from this column. A non-NULL value also
-- serves as the trial-used marker: one local trial per studio, ever.
--
-- Grants: no change. The column rides the existing public.users table;
-- writes happen through the service-role client (the authenticated role
-- holds only column-level UPDATE on email/stripe_customer_id since 003).

alter table public.users
	add column if not exists trial_ends_at timestamptz;

insert into public.feature_flags (key, enabled)
values ('no_card_trial', false)
on conflict (key) do nothing;
