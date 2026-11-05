-- Fixture schema for the money-path RPC tests: the minimal tables
-- and columns the three invoice RPCs touch, mirroring the real
-- definitions (000 base schema + 006 invoices + 021 additions).
-- Synthetic throwaway database only — never a real schema source.

do $$ begin
	if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
	if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
	if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;

create table public.projects (
	id uuid primary key
);

create table public.invoices (
	id uuid primary key,
	project_id uuid not null references public.projects(id),
	status text not null constraint invoices_status_check
		check (status in ('draft', 'sent', 'paid', 'overdue', 'void', 'refunded', 'disputed')),
	amount_cents integer not null,
	late_fee_cents integer not null default 0,
	stripe_connected_account_id text,
	stripe_payment_intent_id text,
	milestone_id uuid,
	paid_at timestamptz,
	application_fee_cents integer,
	paid_by_email text
);

create table public.project_milestones (
	id uuid primary key,
	project_id uuid not null,
	title text,
	paid_at timestamptz
);

create table public.project_files (
	id uuid primary key,
	project_id uuid not null,
	is_vault boolean not null default false,
	released_at timestamptz,
	released_by text,
	released_by_invoice_id uuid references public.invoices(id),
	milestone_id uuid,
	deleted_at timestamptz,
	file_name text
);

create table public.processed_stripe_events (
	event_id text primary key,
	type text,
	created_at timestamptz not null default now()
);

create table public.project_activities (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null,
	action_type text,
	description text,
	created_at timestamptz not null default now()
);
