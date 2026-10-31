-- 0_base_functions.sql — the pre-chain function layer (companion to 000).
--
-- WHY A SEPARATE FILE (Lane A finding #3, 2026-10-31): this content
-- first shipped inside 000_base_schema.sql (Part 2). Lane A then
-- failed at 025 AGAIN, identically — because the runner's ledger
-- matches a file as recorded BY VERSION STRING, and staging's ledger
-- already held version '000' from the tables-only run. The amended
-- 000 was skipped whole; its new section could never execute there.
-- The law this proves: migrations are append-only, INCLUDING the
-- base file — a fix to an already-recorded migration is a dead
-- letter; base-layer fixes ship as new files, like everything else.
--
-- WHY VERSION '0': the ledger keys on the version STRING, so '0' is
-- a distinct key from '000' (this file is unrecorded everywhere).
-- Numeric order ties at 0 with 000_base_schema, and the runner's
-- name tiebreak orders '000_base_schema' first — so on a fresh
-- database the order is: base tables (000), base functions (0), then
-- 001 onward. On production, version '0' is unrecorded, so this file
-- EXECUTES there — which is safe only because of the guard design
-- below.
--
-- CONTENT: public.handle_new_user() + its auth.users trigger — the
-- only object the numbered chain references but never creates (025
-- revokes EXECUTE on it; full sweep in PR #177 Addendum 3). It is
-- the dashboard-era auth trigger function: SECURITY DEFINER, fired
-- on auth.users insert, it creates the public.users row on first
-- login with a lowercased email (the behavior contract read from
-- src/lib/grants.js and the Stripe webhook's email handling).
--
-- GUARD DESIGN (the production edge): on production these objects
-- EXIST. CREATE OR REPLACE would rewrite the live definition — a
-- rewrite, not a no-op — so it is not used. Each creation sits in a
-- DO block behind a catalog existence check (pg_proc; pg_trigger
-- joined on tgfoid, guarded by the FUNCTION the trigger fires, never
-- by trigger name). On production the checks read true and NO
-- statement executes; on a fresh database the pair is created.
-- Named unverifiables, safe because of the guards and flagged for
-- main's live cross-check: production's exact function body text,
-- and its trigger's name.

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_proc p
		JOIN pg_namespace n ON n.oid = p.pronamespace
		WHERE n.nspname = 'public' AND p.proname = 'handle_new_user'
	) THEN
		CREATE FUNCTION public.handle_new_user()
		RETURNS trigger
		LANGUAGE plpgsql
		SECURITY DEFINER
		SET search_path = ''
		AS $fn$
		BEGIN
			INSERT INTO public.users (id, email)
			VALUES (NEW.id, lower(NEW.email))
			ON CONFLICT (id) DO NOTHING;
			RETURN NEW;
		END;
		$fn$;
	END IF;
END $$;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_trigger t
		JOIN pg_class c ON c.oid = t.tgrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_proc p ON p.oid = t.tgfoid
		WHERE NOT t.tgisinternal
			AND n.nspname = 'auth' AND c.relname = 'users'
			AND p.proname = 'handle_new_user'
	) THEN
		CREATE TRIGGER on_auth_user_created
			AFTER INSERT ON auth.users
			FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
	END IF;
END $$;
