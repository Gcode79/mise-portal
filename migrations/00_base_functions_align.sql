-- 00_base_functions_align.sql — production-fidelity alignment for
-- public.handle_new_user() (companion to 000 + 0_base_functions).
--
-- WHY THIS FILE EXISTS: main's live cross-check (2026-10-31, Mise
-- Project SQL editor, read-only, run AFTER Lane B's production
-- migrate) pulled production's actual definition. The guards in
-- 0_base_functions held exactly as designed — production still
-- carries the untouched dashboard-era original — but the original's
-- body differs from the reconstruction in 0_base_functions in three
-- real ways:
--   1. ROLE: production inserts role = 'client' EXPLICITLY; the
--      reconstruction relies on the column default. (000 settles
--      users.role as NOT NULL DEFAULT 'client', so the two agree
--      today — but only through the default; this alignment removes
--      the dependence.)
--   2. EMAIL CASE: production inserts NEW.email AS-IS; the
--      reconstruction lowercases. The lowercasing was inferred from
--      the Stripe webhook's comment ("to match users.email, which
--      the handle_new_user trigger lowercases") — the live function
--      does no such thing. Supabase Auth normalizes addresses to
--      lowercase at registration, so in practice NEW.email arrives
--      lowercase and the two bodies agree on real signups — but that
--      agreement rides on an upstream platform behavior, not on the
--      function. Exact fidelity removes the reliance.
--   3. CONFLICT: production has NO ON CONFLICT clause — a duplicate
--      insert errors. The reconstruction's DO NOTHING swallows it.
-- (search_path 'public' vs '' was cosmetic; the verbatim copy below
-- adopts production's form anyway.)
--
-- WHY VERSION '00': the runner's ledger matches recorded files by
-- version STRING (see 0_base_functions' header, Lane A finding #3),
-- so '00' is a distinct key from '000' and '0' — this file is
-- unrecorded on every database, including production. Numeric order
-- ties at 0; the name tiebreak orders the base layer:
--   000_base_schema -> 00_base_functions_align -> 0_base_functions
-- Running BEFORE 0_base_functions is deliberate and safe in all
-- three worlds:
--   - FRESH database: the function does not exist yet, so this file
--     creates it directly in production's exact form; the catalog
--     guards in 0_base_functions then leave it (and still create
--     the trigger, which this file deliberately does not touch).
--   - RECONSTRUCTION database (e.g. staging today): the existing
--     definition carries the reconstruction's fingerprint (see the
--     guard below) and is replaced with production's exact body.
--     The trigger binds the function by identity, not by body, so
--     replacing the body keeps the trigger working.
--   - PRODUCTION: the existing definition is production's own —
--     it carries neither fingerprint marker, the guard reads false,
--     and NO statement executes. True no-op, same doctrine as the
--     base files: an unrecognized definition is never touched.
--
-- THE GUARD: the current definition is read back with
-- pg_get_functiondef and tested for the reconstruction's two
-- fingerprint markers — 'ON CONFLICT' and 'lower(NEW.email)'.
-- Production's body contains neither. A definition matching neither
-- marker and not missing is left exactly as found.

DO $$
DECLARE
	fn_def text;
BEGIN
	SELECT pg_get_functiondef(p.oid) INTO fn_def
	FROM pg_proc p
	JOIN pg_namespace n ON n.oid = p.pronamespace
	WHERE n.nspname = 'public' AND p.proname = 'handle_new_user' AND p.pronargs = 0
	ORDER BY p.oid
	LIMIT 1;

	IF fn_def IS NULL OR fn_def LIKE '%ON CONFLICT%' OR fn_def LIKE '%lower(NEW.email)%' THEN
		CREATE OR REPLACE FUNCTION public.handle_new_user()
		RETURNS trigger
		LANGUAGE plpgsql
		SECURITY DEFINER
		SET search_path TO 'public'
		AS $fn$
		BEGIN
			INSERT INTO public.users (id, email, role) VALUES (NEW.id, NEW.email, 'client');
			RETURN NEW;
		END;
		$fn$;
	END IF;
END $$;
