-- 039_terms_acceptance_audit_log.sql
-- Clickwrap consent audit trail for M&A due diligence.
-- Logs every ToS/Privacy Policy acceptance with IP, timestamp, version, and user agent.
-- Run AFTER 038.

-- Table
CREATE TABLE IF NOT EXISTS public.terms_acceptances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    ip_address TEXT,
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    tos_version TEXT NOT NULL,
    privacy_version TEXT NOT NULL,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index for audit lookups by user
CREATE INDEX IF NOT EXISTS idx_terms_acceptances_user_id ON public.terms_acceptances(user_id);
CREATE INDEX IF NOT EXISTS idx_terms_acceptances_accepted_at ON public.terms_acceptances(accepted_at DESC);

-- RLS: users can read their own acceptance records; only service_role writes
ALTER TABLE public.terms_acceptances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read own terms acceptances" ON public.terms_acceptances;
CREATE POLICY "Users can read own terms acceptances"
    ON public.terms_acceptances FOR SELECT
    USING (auth.uid() = user_id);

-- No INSERT/UPDATE/DELETE policies for authenticated users.
-- Writes happen exclusively via service_role (server-side signup action).

-- Grants (per Supabase grant contract: minimal per role, never GRANT ALL to anon)
REVOKE ALL ON public.terms_acceptances FROM public, anon, authenticated;
GRANT SELECT ON public.terms_acceptances TO authenticated;
GRANT ALL ON public.terms_acceptances TO service_role;

-- Carry clickwrap consent metadata through pending_agency_grants so
-- applyPendingGrants() can log the acceptance when the user row exists.
ALTER TABLE public.pending_agency_grants
    ADD COLUMN IF NOT EXISTS tos_version TEXT,
    ADD COLUMN IF NOT EXISTS privacy_version TEXT,
    ADD COLUMN IF NOT EXISTS consent_ip TEXT,
    ADD COLUMN IF NOT EXISTS consent_ua TEXT,
    ADD COLUMN IF NOT EXISTS consent_at TIMESTAMPTZ;
