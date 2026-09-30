-- 025_rpc_grant_hardening_public.sql
--
-- Completes 024_rpc_grant_hardening.sql.
--
-- 024 revoked anon/authenticated EXECUTE on the 7 SECURITY DEFINER RPCs, which
-- carried explicit `anon=X, authenticated=X` entries in pg_proc.proacl. Three
-- functions were not reached by that pattern:
--
--   * check_client_cap()    - BEFORE INSERT trigger on projects
--   * check_storage_cap()   - BEFORE INSERT trigger on project_files
--   * handle_new_user()     - trigger on auth.users (Supabase-managed)
--
-- Their EXECUTE was held by the PUBLIC pseudo-role — the leading `=X/postgres`
-- entry in proacl — not by an explicit anon/authenticated grant. `revoke ...
-- from anon, authenticated` therefore left it untouched. These revokes target
-- PUBLIC directly.
--
-- Revoking PUBLIC EXECUTE does not stop a trigger from firing. Postgres checks
-- the privilege on the TABLE operation (the INSERT/UPDATE that fires the
-- trigger), not on the trigger function's EXECUTE grant, so the client-cap
-- trigger, the storage-cap trigger and the new-user signup trigger all keep
-- working exactly as before. This is standard trigger-function hardening and
-- applies to the Supabase-managed handle_new_user trigger no differently from
-- the two we own.
--
-- After this migration no SECURITY DEFINER function in public is executable by
-- anon or authenticated; all are service_role-only.
--
-- Idempotent: re-running revokes the same grants with no error.

revoke execute on function public.check_client_cap() from public;
revoke execute on function public.check_storage_cap() from public;
revoke execute on function public.handle_new_user() from public;
