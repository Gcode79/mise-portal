-- 006_invoices.sql
-- Phase 1 money loop: client invoices, Stripe Connect take, payment-triggered
-- vault release.
--
-- STATUS: APPLIED 2026-09-29 to production (Mise-Project, zhfpvkiqumzemknpfitp)
-- via Supabase Dashboard SQL editor. Verified: invoices +
-- processed_stripe_events tables exist, users columns present,
-- RLS enabled on both new tables, 4 indexes created.
-- Note: applied via SQL editor, so it is NOT recorded in
-- supabase_migrations.schema_migrations. The file is idempotent
-- (all statements use IF NOT EXISTS), so re-running is safe.
--
-- Design notes:
--  * invoices.status is the state machine: draft -> sent -> paid | overdue | void.
--    Transitions are enforced in app code; the CHECK only bounds the values.
--  * take_rate_bps is snapshotted onto the invoice at issue time, so a later
--    platform rate change never rewrites the terms of an outstanding invoice.
--    Founding studios snapshot 300 forever (founding lock).
--  * An invoice releases ALL currently-locked vault files on its project.
--    Per-file / milestone linking is a later phase; no join table here.
--  * processed_stripe_events gives the webhook idempotent event handling:
--    the event id is claimed (INSERT) before any state change, so a Stripe
--    retry or replay can never double-mark an invoice or double-release files.
--  * RLS follows the repo convention (004_founding_interest,
--    pending_agency_grants): enabled, no policies (deny all), service_role
--    only. All invoice reads/writes go through the admin client behind
--    code-level entitlement checks (canAccessProject), which fail closed.

-- Agency Stripe Connect + take-rate columns.
alter table public.users
	add column if not exists stripe_connect_account_id text,
	add column if not exists stripe_connect_onboarded boolean not null default false,
	add column if not exists is_founding boolean not null default false,
	add column if not exists founding_take_rate_bps integer,
	add column if not exists take_rate_bps integer not null default 300;

comment on column public.users.stripe_connect_account_id is
	'Stripe Connect Express account id (acct_...). The studio is the merchant of record; Mise takes an application fee per charge.';
comment on column public.users.stripe_connect_onboarded is
	'True once the studio completed Connect onboarding (charges_enabled on the account).';
comment on column public.users.is_founding is
	'Founding cohort studios. Their take rate is pinned at founding_take_rate_bps forever.';
comment on column public.users.founding_take_rate_bps is
	'Locked take rate in basis points for founding studios (300 = 3%). Set once when founding is granted; never changed by platform rate rises.';
comment on column public.users.take_rate_bps is
	'Display/default take rate in basis points. The invoice snapshots its own copy at issue time.';

create table if not exists public.invoices (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects(id) on delete cascade,
	agency_id uuid not null references public.users(id) on delete cascade,
	amount_cents integer not null check (amount_cents > 0),
	currency text not null default 'usd',
	status text not null default 'draft'
		check (status in ('draft', 'sent', 'paid', 'overdue', 'void')),
	take_rate_bps integer not null,
	stripe_checkout_session_id text,
	stripe_payment_intent_id text,
	stripe_connected_account_id text,
	application_fee_cents integer,
	due_at timestamptz,
	sent_at timestamptz,
	paid_at timestamptz,
	last_reminder_at timestamptz,
	reminder_count integer not null default 0,
	created_at timestamptz not null default now()
);

comment on table public.invoices is
	'Client invoices. Payment (via Stripe Connect Checkout) flips status to paid, which triggers vault release.';
comment on column public.invoices.take_rate_bps is
	'Snapshotted at issue time from takeRateBpsForAgency(). Later platform rate changes do not rewrite outstanding invoices.';

create table if not exists public.processed_stripe_events (
	event_id text primary key,
	type text not null,
	created_at timestamptz not null default now()
);

comment on table public.processed_stripe_events is
	'Claimed Stripe event ids for idempotent webhook handling. Insert-before-act: a replayed event finds its id already here and is skipped.';

revoke all on table public.invoices from PUBLIC, anon, authenticated;
revoke all on table public.processed_stripe_events from PUBLIC, anon, authenticated;

alter table public.invoices enable row level security;
alter table public.processed_stripe_events enable row level security;

create index if not exists invoices_project_idx
	on public.invoices (project_id, created_at desc);
create index if not exists invoices_agency_status_idx
	on public.invoices (agency_id, status);
create index if not exists invoices_checkout_session_idx
	on public.invoices (stripe_checkout_session_id)
	where stripe_checkout_session_id is not null;
-- Reminder sweep: sent invoices past due, oldest reminder first.
create index if not exists invoices_reminder_sweep_idx
	on public.invoices (status, due_at, last_reminder_at)
	where status = 'sent';
