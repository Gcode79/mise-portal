-- 002_multitenant.sql — run AFTER 001_add_plan.sql
--
-- What it does:
--  1. Promotes Joshua's account to platform admin (sees everything).
--  2. Backfills agency_id on existing projects so the new role-based
--     dashboard filter keeps showing them to the owner.
--  3. Creates pending_agency_grants: the Stripe webhook parks a grant here
--     when a brand-new agency pays before their first login; server code
--     (service_role) applies it on first authenticated page load.
--  4. Hardens roles: anon/authenticated clients can no longer UPDATE the
--     role column on public.users. service_role bypasses RLS and grants,
--     so webhooks and server-side grant application still work.
--     Revert with: GRANT UPDATE (role) ON public.users TO anon, authenticated;

-- 1. Platform admin
UPDATE public.users SET role = 'admin' WHERE email = 'j.ortiz1148@gmail.com';

-- 2. Existing projects belong to the admin's agency
UPDATE public.projects
SET agency_id = (SELECT id FROM public.users WHERE email = 'j.ortiz1148@gmail.com')
WHERE agency_id IS NULL;

-- 3. Pending grants table (service_role only — no policies, RLS on, deny all)
CREATE TABLE IF NOT EXISTS public.pending_agency_grants (
    email TEXT PRIMARY KEY,
    plan TEXT NOT NULL,
    stripe_customer_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.pending_agency_grants ENABLE ROW LEVEL SECURITY;

-- 4. Nobody except service_role may change roles
REVOKE UPDATE (role) ON public.users FROM anon, authenticated;
