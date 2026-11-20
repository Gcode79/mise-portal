-- 065_subscriber_pulse.sql
--
-- Subscriber Pulse: per-account inactivity tracking for subscribing
-- studios (role = 'agency'), a stored health tier, and the nudge log
-- that makes each check-in email send at most once per mark per
-- inactivity streak.
--
-- Grant posture: NOTHING new is granted to anon or authenticated.
-- public.users keeps its post-003 shape (authenticated holds only
-- column-level UPDATE on email / stripe_customer_id); the new columns
-- are written by service_role only — the activity touch in
-- hooks.server.js, the sweep, and the unsubscribe endpoint all run
-- under the admin client. The nudge log is server-only data in the
-- 006/061 pattern: RLS on, no policies, revoked from client roles.

alter table public.users
	add column if not exists last_active_at timestamptz,
	add column if not exists pulse_health_tier text not null default 'active',
	add column if not exists is_test boolean not null default false,
	add column if not exists pulse_email_opt_out boolean not null default false,
	add column if not exists pulse_episode_started_at timestamptz,
	add column if not exists pulse_watermark text not null default 'none';

alter table public.users
	drop constraint if exists users_pulse_health_tier_check;
alter table public.users
	add constraint users_pulse_health_tier_check
	check (pulse_health_tier in ('active', 'slipping', 'inactive'));

alter table public.users
	drop constraint if exists users_pulse_watermark_check;
alter table public.users
	add constraint users_pulse_watermark_check
	check (pulse_watermark in ('none', 'day3', 'day5', 'day7'));

comment on column public.users.last_active_at is
	'Last authenticated presence of this account in the app, touched (throttled to 1/hour) by hooks.server.js for role = agency rows. Subscriber Pulse measures inactivity from this value. NULL = never observed since the column landed.';
comment on column public.users.pulse_health_tier is
	'Subscriber Pulse health rating, recomputed by the pulse sweep: active (< 3 days inactive), slipping (3-6), inactive (7+). Reporting field — sends key off the nudge log and live account state, never off this column alone.';
comment on column public.users.is_test is
	'Controlled test account (owner-classified). Test accounts are excluded from Pulse and from all commercial automation counts.';
comment on column public.users.pulse_email_opt_out is
	'True once the account unsubscribes from Pulse check-in email. Suppresses Pulse only; transactional billing mail is unaffected.';
comment on column public.users.pulse_episode_started_at is
	'The inactivity episode the Pulse watermark belongs to: a copy of last_active_at as observed by the sweep. When last_active_at advances past this value, the episode has ended — the sweep opens a fresh watermark cycle (§5).';
comment on column public.users.pulse_watermark is
	'Per-account, per-episode watermark: the highest nudge mark (day3/day5/day7) already sent for the episode named by pulse_episode_started_at. The fast due-ness gate; the nudge log UNIQUE is the hard guarantee behind it (§5).';

-- Launch clock: last sign-in was never recorded before this migration,
-- so existing studios have no honest streak start. Start every eligible
-- account''s clock at migration time instead of backdating to
-- created_at — otherwise every dormant studio would cross the day-7
-- mark on the first sweep and receive the final email first.
update public.users
set last_active_at = now()
where role = 'agency' and last_active_at is null;

-- Sweep candidate scan: eligible statuses for one role.
create index if not exists users_pulse_sweep_idx
	on public.users (subscription_status, last_active_at)
	where role = 'agency';

create table if not exists public.subscriber_pulse_nudges (
	id uuid primary key default gen_random_uuid(),
	agency_id uuid not null references public.users(id) on delete cascade,
	nudge_key text not null
		check (nudge_key in ('day3', 'day5', 'day7')),
	milestone_target text not null
		check (milestone_target in ('first_project', 'first_vault_lock', 'first_client_share', 'dashboard')),
	streak_started_at timestamptz not null,
	subject text not null,
	email_to text not null,
	sent_at timestamptz not null default now(),
	unique (agency_id, nudge_key, streak_started_at)
);

comment on table public.subscriber_pulse_nudges is
	'One row per Pulse check-in actually sent. The UNIQUE (agency_id, nudge_key, streak_started_at) is the idempotency rule: one inactivity streak can receive each mark at most once, ever. A new streak (activity touched last_active_at) starts a new streak_started_at and can be nudged again, subject to the weekly cap.';
comment on column public.subscriber_pulse_nudges.streak_started_at is
	'The last_active_at value the streak is measured from, copied at send time. This is the idempotency anchor — not the send date.';

create index if not exists subscriber_pulse_nudges_agency_idx
	on public.subscriber_pulse_nudges (agency_id, sent_at desc);

revoke all on table public.subscriber_pulse_nudges from public, anon, authenticated;
alter table public.subscriber_pulse_nudges enable row level security;

-- Owner-ruled exclusions: these identities are never evaluated and
-- never sent to (§8). Email-based, matched case-insensitively on the
-- lowercased address. Same server-only pattern as the nudge log.
-- Seed rows are inserted at deploy time (§8 lists them), not here.
create table if not exists public.pulse_exclusions (
	email text primary key,
	reason text not null,
	created_at timestamptz not null default now()
);

comment on table public.pulse_exclusions is
	'Email addresses excluded from all Subscriber Pulse evaluation and sends (owner identities, the controlled test identity). Store lowercased; the sweep matches lower(trim(users.email)) against this list. TEST-classified accounts are additionally excluded via users.is_test.';

revoke all on table public.pulse_exclusions from public, anon, authenticated;
alter table public.pulse_exclusions enable row level security;
