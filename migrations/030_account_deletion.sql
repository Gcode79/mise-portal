-- 030_account_deletion.sql — Soft-delete for user accounts.
--
-- Joshua's policy (2026-09-30):
--   1. Users may delete their own account → soft-delete (deleted_at).
--   2. Only admins perform system-level deletion (also soft by default).
--   3. Money moves (invoices, retainers) stay available to admin regardless.
--
-- The row is never removed by normal flows, so every FK stays intact and
-- the admin keeps full relational context on financial records. A true
-- hard purge is an explicit admin action and is refused by the app layer
-- while any invoices or retainers reference the user (the existing
-- ON DELETE CASCADE FKs are left as-is; the purge guard makes them
-- unreachable for accounts with money history).

alter table public.users add column if not exists deleted_at timestamptz;

-- Small partial index: only deleted rows are indexed, which is exactly
-- what the admin's deleted-account views query.
create index if not exists users_deleted_at_idx on public.users(deleted_at)
	where deleted_at is not null;
