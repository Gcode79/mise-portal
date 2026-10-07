-- 042_mise_partners_affiliates.sql
--
-- Mise Partners (affiliate program) + White-Label custom domains + feature flags.
--
-- Tables:
--   feature_flags          — kill-switches; going live is a single row flip.
--   affiliates             — partner enrollment (service_role only).
--   affiliate_clicks       — click stats (service_role only, never payout).
--   affiliate_attributions — one row per referred customer, ever (UNIQUE user_id).
--   studio_domains         — white-label custom domains (service_role only).
-- Columns:
--   users.ref_code                 — referral code captured at signup.
--   pending_agency_grants.ref_code — carried through the pre-login grant.
--
-- RLS posture (grant contract): REVOKE ALL from public/anon/authenticated,
-- ENABLE ROW LEVEL SECURITY, no policies (deny-all — same convention as
-- founding_interest and pending_agency_grants). Every read/write goes through
-- the service_role client in server code; anon/authenticated get nothing.
-- ---------------------------------------------------------------------------

-- Feature flags -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feature_flags (
    key TEXT PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON public.feature_flags FROM public;
REVOKE ALL ON public.feature_flags FROM anon;
REVOKE ALL ON public.feature_flags FROM authenticated;
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;

INSERT INTO public.feature_flags (key, enabled)
VALUES ('mise_partners', false), ('whitelabel_launch', false)
ON CONFLICT (key) DO NOTHING;

-- Affiliates ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.affiliates (
    id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    payout_method TEXT NOT NULL,
    payout_details TEXT,
    status TEXT NOT NULL DEFAULT 'active'
);
REVOKE ALL ON public.affiliates FROM public;
REVOKE ALL ON public.affiliates FROM anon;
REVOKE ALL ON public.affiliates FROM authenticated;
ALTER TABLE public.affiliates ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.affiliate_clicks (
    id TEXT PRIMARY KEY,
    clicked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    affiliate_id TEXT NOT NULL REFERENCES public.affiliates(id) ON DELETE CASCADE,
    landing_page TEXT
);
REVOKE ALL ON public.affiliate_clicks FROM public;
REVOKE ALL ON public.affiliate_clicks FROM anon;
REVOKE ALL ON public.affiliate_clicks FROM authenticated;
ALTER TABLE public.affiliate_clicks ENABLE ROW LEVEL SECURITY;

-- One attribution per customer, ever. The UNIQUE(user_id) makes Stripe
-- webhook redeliveries and duplicate invoice events no-ops.
CREATE TABLE IF NOT EXISTS public.affiliate_attributions (
    id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    affiliate_id TEXT NOT NULL REFERENCES public.affiliates(id) ON DELETE RESTRICT,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL DEFAULT 'first_payment',
    plan TEXT NOT NULL,
    billing_interval TEXT NOT NULL DEFAULT 'month',
    amount_cents INTEGER NOT NULL DEFAULT 0,
    commission_cents INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    payable_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    UNIQUE (user_id)
);
REVOKE ALL ON public.affiliate_attributions FROM public;
REVOKE ALL ON public.affiliate_attributions FROM anon;
REVOKE ALL ON public.affiliate_attributions FROM authenticated;
ALTER TABLE public.affiliate_attributions ENABLE ROW LEVEL SECURITY;

-- White-label custom domains ------------------------------------------------
CREATE TABLE IF NOT EXISTS public.studio_domains (
    id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    agency_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    domain TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'dns_pending',
    verification_token TEXT NOT NULL,
    verified_at TIMESTAMPTZ,
    resend_domain_id TEXT,
    email_dns_verified BOOLEAN NOT NULL DEFAULT false
);
REVOKE ALL ON public.studio_domains FROM public;
REVOKE ALL ON public.studio_domains FROM anon;
REVOKE ALL ON public.studio_domains FROM authenticated;
ALTER TABLE public.studio_domains ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS studio_domains_agency_idx ON public.studio_domains (agency_id);

-- Referral code columns ------------------------------------------------------
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS ref_code TEXT;
ALTER TABLE public.pending_agency_grants ADD COLUMN IF NOT EXISTS ref_code TEXT;

-- ---------------------------------------------------------------------------
-- Verification: structural assertions only. Behavioural proof lives in
-- tests/affiliates.test.mjs (commission math, code normalization) and the
-- route/handler tests.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_tables TEXT[] := ARRAY['feature_flags','affiliates','affiliate_clicks','affiliate_attributions','studio_domains'];
    v_t TEXT;
    v_rls BOOLEAN;
    v_policies INTEGER;
    v_flags INTEGER;
    v_unique BOOLEAN;
BEGIN
    FOREACH v_t IN ARRAY v_tables LOOP
        SELECT c.relrowsecurity INTO v_rls
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = v_t;
        IF v_rls IS NOT TRUE THEN
            RAISE EXCEPTION '042 verification failed: RLS not enabled on %', v_t;
        END IF;
        -- Deny-all posture: no policies for anon/authenticated on these tables.
        SELECT count(*) INTO v_policies FROM pg_policies
        WHERE schemaname = 'public' AND tablename = v_t;
        IF v_policies <> 0 THEN
            RAISE EXCEPTION '042 verification failed: expected zero policies on % (deny-all), found %', v_t, v_policies;
        END IF;
        -- No grants to public/anon/authenticated.
        IF EXISTS (
            SELECT 1 FROM information_schema.role_table_grants
            WHERE table_schema = 'public' AND table_name = v_t
              AND grantee IN ('PUBLIC','anon','authenticated')
        ) THEN
            RAISE EXCEPTION '042 verification failed: grant found to public/anon/authenticated on %', v_t;
        END IF;
    END LOOP;

    SELECT count(*) INTO v_flags FROM public.feature_flags
    WHERE key IN ('mise_partners','whitelabel_launch');
    IF v_flags <> 2 THEN
        RAISE EXCEPTION '042 verification failed: expected 2 feature flags, found %', v_flags;
    END IF;
    -- Both ship OFF.
    IF EXISTS (SELECT 1 FROM public.feature_flags WHERE enabled = true) THEN
        RAISE EXCEPTION '042 verification failed: a feature flag shipped ON';
    END IF;

    -- One commission per customer, ever.
    SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.affiliate_attributions'::regclass
          AND contype = 'u'
          AND pg_get_constraintdef(oid) ILIKE '%user_id%'
    ) INTO v_unique;
    IF v_unique IS NOT TRUE THEN
        RAISE EXCEPTION '042 verification failed: UNIQUE(user_id) missing on affiliate_attributions';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='users' AND column_name='ref_code'
    ) THEN
        RAISE EXCEPTION '042 verification failed: users.ref_code missing';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='pending_agency_grants' AND column_name='ref_code'
    ) THEN
        RAISE EXCEPTION '042 verification failed: pending_agency_grants.ref_code missing';
    END IF;

    RAISE NOTICE 'Migration 042 applied: Mise Partners + studio_domains + feature flags (all OFF)';
END $$;
