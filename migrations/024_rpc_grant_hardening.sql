-- 024_rpc_grant_hardening.sql
--
-- Close the anon/authenticated EXECUTE grants on every SECURITY DEFINER
-- function in the public schema.
--
-- Why. Migrations 007/014/019/021/022 all used the same pattern:
--
--     revoke all on function <sig> from public;
--     grant execute on function <sig> to service_role;
--
-- That intent is "service_role only", but it never achieved it. Supabase's
-- ALTER DEFAULT PRIVILEGES grants EXECUTE to `anon` and `authenticated` as
-- SEPARATE roles, so `revoke ... from public` removed only the PUBLIC
-- pseudo-role grant. The explicit anon/authenticated grants survived, and the
-- functions remained callable by anyone holding the anon key — which is a
-- public constant in wrangler.toml and ships to every browser.
--
-- Impact. These are SECURITY DEFINER, so they execute as the owner and bypass
-- RLS on the tables they touch:
--   * accept_project_invite  -> insert arbitrary project_members rows and
--                                increment project_invites.uses. A membership
--                                grant primitive, reachable unauthenticated.
--   * apply_invoice_payment   -> mark an invoice paid and release vault files.
--   * apply_invoice_refund    -> flip paid->refunded, re-lock files.
--   * apply_invoice_dispute   -> flip paid->disputed/refunded, re-lock files.
--   * reconcile_paid_unreleased -> release stuck vault files.
--   * create_project_milestone   -> insert milestones past the plan cap.
--   * record_invoice_payment_failed -> mutate subscription past-due state.
--
-- Also swept (found by querying pg_proc for SECURITY DEFINER + anon/authenticated
-- EXECUTE, not from the original list):
--   * check_client_cap()   - BEFORE INSERT trigger fn on projects
--   * check_storage_cap()  - BEFORE INSERT trigger fn on project_files
--   * handle_new_user()    - auth.users trigger fn; Supabase-created, never
--                             intended to be publicly executable
--
-- IMPORTANT — what this migration actually changed, verified after apply:
--   Revoked anon/authenticated EXECUTE on the 7 RPCs below (they carried
--   explicit `anon=X,authenticated=X` entries in pg_proc.proacl, which
--   `revoke ... from anon, authenticated` does remove).
--
--   Did NOT change check_client_cap, check_storage_cap or handle_new_user.
--   Their EXECUTE was held via the PUBLIC pseudo-role (`=X/postgres` in proacl)
--   rather than explicit anon/authenticated entries, so revoking from
--   anon/authenticated left it intact. They are completed in
--   025_rpc_grant_hardening_public.sql, which revokes from PUBLIC.
--
-- Trigger functions are never called directly over PostgREST — they are invoked
-- by their triggers, and Postgres checks EXECUTE on the table operation, not on
-- the function, so neither 024 nor 025 stops a trigger from firing.
--
-- Call-site safety. Every .rpc() call in src/ goes through getAdminClient()
-- (service_role) or the server-only supabaseAdmin helper. There are no browser
-- callers and no client-side .rpc() invocation, so service_role-only is
-- sufficient and correct.
--
-- Idempotent: re-running revokes the same grants again with no error.

-- 1. accept_project_invite (022)
revoke execute on function public.accept_project_invite(uuid, uuid, uuid, text, integer) from anon, authenticated;

-- 2. apply_invoice_payment (007 -> 014 -> 019 -> 021)
revoke execute on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) from anon, authenticated;

-- 3. apply_invoice_refund (021)
revoke execute on function public.apply_invoice_refund(text, text, uuid, uuid, integer, integer) from anon, authenticated;

-- 4. apply_invoice_dispute (021)
revoke execute on function public.apply_invoice_dispute(text, text, uuid, uuid, text) from anon, authenticated;

-- 5. reconcile_paid_unreleased (014)
revoke execute on function public.reconcile_paid_unreleased(boolean) from anon, authenticated;

-- 6. create_project_milestone (014)
revoke execute on function public.create_project_milestone(uuid, text, integer, date) from anon, authenticated;

-- 7. record_invoice_payment_failed
revoke execute on function public.record_invoice_payment_failed(text, text, uuid, text) from anon, authenticated;

-- 8/9/10. check_client_cap, check_storage_cap, handle_new_user
--
-- NOT handled here. These three held EXECUTE via the PUBLIC pseudo-role
-- (=X/postgres in proacl), not explicit anon/authenticated entries, so the
-- `revoke ... from anon, authenticated` pattern below does not reach them.
-- They are completed in 025_rpc_grant_hardening_public.sql.

comment on function public.accept_project_invite(uuid, uuid, uuid, text, integer) is
	'Atomic invite acceptance: idempotent member insert + guarded capacity claim in one transaction. SECURITY DEFINER; server (service_role) only - v024 revoked anon/authenticated EXECUTE.';
comment on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) is
	'Atomic invoice payment: claim event + mark paid + milestone-scoped vault release + activity trail. SECURITY DEFINER; server (service_role) only - v024 revoked anon/authenticated EXECUTE.';
comment on function public.apply_invoice_refund(text, text, uuid, uuid, integer, integer) is
	'Atomic invoice refund: claim event + paid->refunded + precise vault re-lock. SECURITY DEFINER; server (service_role) only - v024 revoked anon/authenticated EXECUTE.';
comment on function public.apply_invoice_dispute(text, text, uuid, uuid, text) is
	'Atomic dispute lifecycle. SECURITY DEFINER; server (service_role) only - v024 revoked anon/authenticated EXECUTE.';
comment on function public.reconcile_paid_unreleased(boolean) is
	'Safety net for files stuck behind paid milestone invoices. SECURITY DEFINER; server (service_role) only - v024 revoked anon/authenticated EXECUTE.';
comment on function public.create_project_milestone(uuid, text, integer, date) is
	'Atomic milestone creation with per-plan cap behind a project row lock. SECURITY DEFINER; server (service_role) only - v024 revoked anon/authenticated EXECUTE.';
comment on function public.record_invoice_payment_failed(text, text, uuid, text) is
	'Records subscription past-due state on invoice.payment_failed. SECURITY DEFINER; server (service_role) only - v024 revoked anon/authenticated EXECUTE.';
