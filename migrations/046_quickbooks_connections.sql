-- 046_quickbooks_connections.sql
-- Intuit OAuth tokens for QuickBooks Online invoice sync, plus the feature flag.
--
-- Same posture as 043 (drive_connections) and 045 (gmail_connections):
-- RLS on, ZERO policies, no grants to anon/authenticated. These are bearer
-- tokens for a real bookkeeping system — they can read and write the studio's
-- financial records. service_role only.
--
-- Separate table, not a provider column on drive_connections: that table has
-- UNIQUE(user_id) for one Drive connection per account.
--
-- NOT YET APPLIED. Awaiting Joshua's approval.

create table if not exists public.quickbooks_connections (
	id                uuid primary key default gen_random_uuid(),
	user_id           uuid not null references auth.users(id) on delete cascade,
	-- Intuit calls this the realm id: the QuickBooks company. Every QBO API
	-- call is scoped to it, so it is required, not optional.
	realm_id          text not null,
	company_name      text,
	access_token      text not null,
	refresh_token     text not null,
	token_expires_at  timestamptz,
	scope             text,
	-- Sandbox vs production company. Getting this wrong posts to the wrong
	-- books, so it is stored explicitly rather than inferred from a flag.
	environment       text not null default 'sandbox'
	                  check (environment in ('sandbox', 'production')),
	connected_at      timestamptz not null default now(),
	updated_at        timestamptz not null default now(),
	constraint quickbooks_connections_one_per_user unique (user_id)
);

create index if not exists quickbooks_connections_user_id_idx
	on public.quickbooks_connections (user_id);

-- 1. REVOKE ALL from the client-facing roles.
revoke all on table public.quickbooks_connections from anon, authenticated;

-- 2. RLS on, no policies: implicit deny for anon/authenticated.
alter table public.quickbooks_connections enable row level security;

-- 3. Minimal grants.
grant select, insert, update, delete on table public.quickbooks_connections to service_role;

comment on table public.quickbooks_connections is
	'Intuit OAuth tokens for QuickBooks Online sync. service_role only; no RLS policies by design.';

-- Provenance for pushed invoices, so a re-sync can update the QBO doc rather
-- than duplicating it, and so a human can see what came from Mise.
--
-- DocNumber is our idempotency key: it is deterministic from the Mise invoice
-- id, so replaying the same invoice updates in place instead of creating a
-- second document in the studio's books.
create table if not exists public.quickbooks_sync_log (
	id             uuid primary key default gen_random_uuid(),
	agency_id      uuid not null references auth.users(id) on delete cascade,
	invoice_id     uuid not null references public.invoices(id) on delete cascade,
	event          text not null check (event in ('created', 'paid', 'voided')),
	qbo_invoice_id text,
	doc_number     text,
	status         text not null check (status in ('synced', 'skipped', 'failed')),
	error_message  text,
	attempts       integer not null default 0,
	created_at     timestamptz not null default now(),
	updated_at     timestamptz not null default now(),
	constraint quickbooks_sync_one_event unique (invoice_id, event)
);

create index if not exists quickbooks_sync_log_agency_idx
	on public.quickbooks_sync_log (agency_id, created_at desc);

revoke all on table public.quickbooks_sync_log from anon, authenticated;
alter table public.quickbooks_sync_log enable row level security;
grant select, insert, update, delete on table public.quickbooks_sync_log to service_role;
comment on table public.quickbooks_sync_log is
	'QuickBooks sync results per Mise invoice. service_role only; no RLS policies by design.';

-- Feature flag: new capability ships off. Flip in /admin/flags, no deploy.
insert into public.feature_flags (key, enabled)
values ('quickbooks_sync', false)
on conflict (key) do nothing;