-- Migration 035: revoke stripe_customer_id write from authenticated role
--
-- SECURITY FIX (CodeRabbit #2): migration 003 granted
--   grant update (email, stripe_customer_id) on public.users to authenticated;
-- The billing portal session creation trusts users.stripe_customer_id. An
-- authenticated user who obtains another customer's Stripe customer ID could
-- overwrite their own row and gain access to that customer's billing portal.
--
-- All application writes of stripe_customer_id now go through getAdminClient()
-- (service_role), which bypasses RLS/grants:
--   src/routes/dashboard/+page.server.js (customer lookup backfill)
--   src/routes/settings/+page.server.js (customer create + lookup backfill)
--   src/routes/api/webhooks/stripe/+server.js (checkout.session.completed)
--   src/lib/grants.js (applyPendingGrants)
-- The email column remains writable by authenticated (used for profile updates).

-- Revoke the overly-broad grant, then re-grant only email.
revoke update on public.users from authenticated;
grant update (email) on public.users to authenticated;
