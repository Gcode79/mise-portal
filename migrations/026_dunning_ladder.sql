-- 026_dunning_ladder.sql
--
-- Dunning ladder: escalating overdue-invoice collection with a one-time late
-- fee and recovery attribution.
--
-- Four new columns on public.invoices, plus one trigger. No RLS changes:
-- existing row-level policies are unchanged and the new columns ride along.
-- No backfill: rows predating this migration enter the ladder at stage 0,
-- and late fees apply only to touches fired after deploy — never retroactive.
--
-- Money-safety notes:
--   * The late fee is applied ONCE per invoice (guarded by late_fee_cents),
--     never compounding.
--   * The fee raises amount_cents, so the existing take-rate math
--     (applicationFeeFor(amount_cents, take_rate_bps) at Checkout Session
--     creation) automatically covers late fees. No webhook/RPC change needed
--     for the take.
--   * Recovery attribution is a BEFORE UPDATE trigger firing inside the same
--     transaction as apply_invoice_payment()'s paid flip — atomic, no
--     JS follow-up race, and it covers every paid path (the RPC is the
--     single funnel for status -> 'paid').

alter table public.invoices
  add column if not exists dunning_stage smallint not null default 0,
  add column if not exists dunning_entered_at timestamptz,
  add column if not exists late_fee_cents integer not null default 0,
  add column if not exists recovered_via_dunning boolean not null default false;

comment on column public.invoices.dunning_stage is
  'Dunning ladder progress: 0 = not started, 1-4 = touches sent. Drives the 4-stage escalation in the invoice-reminders sweep.';
comment on column public.invoices.dunning_entered_at is
  'When the first dunning touch fired. Set once; the recovery-attribution trigger keys off it.';
comment on column public.invoices.late_fee_cents is
  'One-time 5% late fee applied at dunning touch 3. Included in amount_cents; non-zero means the fee was already applied (never applied twice).';
comment on column public.invoices.recovered_via_dunning is
  'True when the invoice was paid after entering dunning. Feeds the studio "Recovered by Mise" counter.';

-- Attribution trigger: an invoice that flips to paid AFTER entering dunning
-- counts as recovered by Mise. BEFORE UPDATE so we can stamp NEW directly.
create or replace function public.flag_dunning_recovery()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'paid' and old.status <> 'paid'
     and new.dunning_entered_at is not null then
    new.recovered_via_dunning := true;
  end if;
  return new;
end;
$$;

-- Hardening, consistent with 024/025: the trigger function must not be
-- directly executable by client roles. The trigger itself fires regardless
-- of EXECUTE grants (firing is not a direct call).
revoke all on function public.flag_dunning_recovery() from public, anon, authenticated;

drop trigger if exists trg_flag_dunning_recovery on public.invoices;
create trigger trg_flag_dunning_recovery
  before update of status on public.invoices
  for each row execute function public.flag_dunning_recovery();
