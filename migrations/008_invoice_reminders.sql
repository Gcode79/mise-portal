-- 008_invoice_reminders.sql
--
-- STATUS: NOT APPLIED. Committed only — needs Joshua's explicit approval
-- before any remote apply (Supabase SQL editor or migration runner).
--
-- The /api/cron/invoice-reminders endpoint selects and updates
-- reminder_count / last_reminder_at on every sweep, but those columns were
-- never created — the live invoices table does not have them (verified
-- 2026-09-29). Without them the endpoint's lookup fails with "column does
-- not exist" and no reminders ever go out, scheduled or not.
--
-- Cadence contract (mirrors the endpoint):
--   * at most 4 reminders per invoice (REMINDER_MAX)
--   * at least 3 days between reminders (REMINDER_MIN_GAP_MS)

alter table public.invoices
	add column if not exists reminder_count integer not null default 0,
	add column if not exists last_reminder_at timestamptz;

comment on column public.invoices.reminder_count is
	'Payment reminders sent for this invoice (cap: 4). Maintained by /api/cron/invoice-reminders.';
comment on column public.invoices.last_reminder_at is
	'When the last payment reminder was sent (min gap: 3 days). Maintained by /api/cron/invoice-reminders.';
