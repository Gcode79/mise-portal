-- 061_platform_dunning_events.sql
--
-- W2-2 (B4 stream 1): the observatory dunning queue needs HISTORY —
-- studios failing to pay MISE, with amounts, attempt counts, decline
-- codes, and dispute deadlines. The webhook handler has always ACTED
-- on these events (past_due flips, recovery flips, the Partners
-- clawback) but stored none of the detail: processed_stripe_events
-- keeps only event id + type for idempotency. So this migration adds
-- the ledger, the webhook starts writing it, and history begins at
-- the deploy that ships it. Nothing is backfilled — events before
-- this table existed were handled, not recorded, and inventing their
-- contents would be fiction.
--
-- Scope discipline (B4): PLATFORM-account events only — a studio's
-- subscription failing to pay Mise. Client invoices live on Connect
-- accounts behind a different webhook endpoint and are stream 2
-- (the per-studio drill-down); they never land here. The writer
-- additionally records only events whose customer resolves to a
-- studio user, so the ledger cannot fill with unrelated platform
-- noise.
--
-- Server-only data, house pattern: RLS on, no policies, revoked
-- from the client-facing roles.

create table if not exists public.platform_dunning_events (
	id               uuid primary key default gen_random_uuid(),
	stripe_event_id  text not null unique,
	event_type       text not null,
	agency_id        uuid,
	customer_id      text,
	invoice_id       text,
	subscription_id  text,
	amount_cents     integer,
	currency         text,
	attempt_count    integer,
	next_attempt_at  timestamptz,
	decline_code     text,
	dispute_id       text,
	dispute_status   text,
	dispute_due_by   timestamptz,
	event_created_at timestamptz not null,
	created_at       timestamptz not null default now()
);

create index if not exists platform_dunning_events_type_idx
	on public.platform_dunning_events (event_type, event_created_at desc);

create index if not exists platform_dunning_events_agency_idx
	on public.platform_dunning_events (agency_id, event_created_at desc);

create index if not exists platform_dunning_events_invoice_idx
	on public.platform_dunning_events (invoice_id);

revoke all on table public.platform_dunning_events from anon, authenticated;
alter table public.platform_dunning_events enable row level security;
