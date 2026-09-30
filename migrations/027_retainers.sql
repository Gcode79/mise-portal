-- 027_retainers.sql
--
-- Retainer / recurring invoices (v1): standing monthly billing agreements.
-- A retainer auto-generates a normal invoice on schedule via the
-- /api/cron/retainer-invoices sweep; the client pays through the existing
-- invoice flow (Checkout -> vault release -> dunning -> recovery counter).
--
-- Tight v1 scope:
--   * Monthly cadence only (column is constrained; other cadences are a
--     schema-compatible future addition).
--   * No proration: mid-cycle changes are cancel + create.
--   * No auto-charging: no Stripe subscriptions, no off-session payments.
--     The retainer only schedules invoice creation -- it is NOT a new
--     money-movement path. issueInvoice() remains the single funnel.
--
-- Money-safety notes:
--   * One ACTIVE retainer per project, enforced by a partial unique index
--     (double billing is a schema violation, not a code path).
--   * The sweep claims a run with a guarded next_run_at update BEFORE
--     issuing: concurrent sweeps can't double-issue, and a failed issuance
--     leaves last_error + a project activity (missed, never silent).
--   * RLS enabled, no policies -- same posture as invoices: service-role
--     server access only, code-level checks.

create table if not exists public.retainers (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'usd',
  cadence text not null default 'monthly' check (cadence = 'monthly'),
  description text,
  status text not null default 'active'
    check (status in ('active', 'paused', 'cancelled')),
  next_run_at timestamptz not null,
  last_run_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);

comment on table public.retainers is
  'Standing monthly billing agreements. The retainer-invoices sweep issues a normal invoice per cycle; clients pay through the standard invoice flow.';
comment on column public.retainers.next_run_at is
  'When the next invoice is due to be generated. Advanced by the sweep with a guarded update before issuing (claim-before-issue).';
comment on column public.retainers.last_error is
  'Last sweep failure for this retainer. A failed run never advances silently: the error is recorded here and as a project activity.';

alter table public.retainers enable row level security;

-- One active retainer per project: double billing must be impossible, not
-- just unlikely. Paused/cancelled rows are history and don't conflict.
create unique index if not exists retainers_one_active_per_project
  on public.retainers (project_id)
  where status = 'active';

-- Sweep lookup: active retainers due to run.
create index if not exists retainers_sweep_idx
  on public.retainers (status, next_run_at);

-- Link invoices back to the retainer that generated them. Retainer invoices
-- are ordinary invoices: dunning, the late fee, vault release, and the
-- recovery counter all apply with no extra code.
alter table public.invoices
  add column if not exists retainer_id uuid
    references public.retainers(id) on delete set null;

comment on column public.invoices.retainer_id is
  'The retainer that generated this invoice, if any. Set by the retainer sweep via issueInvoice().';

create index if not exists invoices_retainer_id_idx
  on public.invoices (retainer_id);
