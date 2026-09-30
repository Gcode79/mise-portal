-- 014_milestone_gated_releases.sql
--
-- STATUS: SUPERSEDED — do NOT apply this file. Its apply_invoice_payment /
-- reconcile_paid_unreleased definitions were re-created with fixes in 019
-- (trash exclusion) and 021 (released_by_invoice_id stamp for refund
-- re-lock). Applying 014 now would REGRESS both functions to the pre-019
-- behavior. The file is kept for history only. The remaining 014 objects
-- (milestone columns, create_project_milestone) were already applied via
-- their own path; verify with the remote migration listing before assuming.
-- Original header preserved below.
--
-- (Original) STATUS: PENDING — needs Joshua's explicit approval before applying via
-- the Supabase Dashboard SQL editor (remote migration). List applied
-- migrations first (MCP list_migrations); 013 must be applied before this.
--
-- Milestones become the money rail: a milestone carries an amount, files are
-- explicitly assigned to at most one milestone, and an invoice can target a
-- milestone. Paying the invoice releases ONLY that milestone's files, atomically.
--
-- Semantics (decided 2026-09-29):
-- - Invoice WITH milestone_id  -> releases that milestone's locked files only.
-- - Invoice WITHOUT milestone_id -> releases locked files with NO milestone
--   assigned. For studios not using milestones this is identical to the old
--   "release everything" behavior (all their files are unassigned).
-- - A file assigned to a milestone NEVER releases via a general invoice.
--   The milestone's payment is the only key.
-- - Payment-gating works at every tier; what scales is milestones per project
--   (Solo 3 / Studio 10 / White-Label unlimited), enforced atomically in
--   create_project_milestone() — never count-then-insert in app code.
-- - A milestone invoice is ALWAYS for the milestone's stored amount. The
--   amount lives in one place (project_milestones.amount_cents); the DB
--   trigger below rejects any drift. To charge a different number, change
--   the milestone amount first (blocked once an invoice is active).
--
-- This migration SUPERSEDES 012's version of apply_invoice_payment(): the
-- 012 messaging fix (conditional invoice_paid text — never claim a release
-- that didn't happen) is preserved here, extended with milestone context.
-- CREATE OR REPLACE / IF NOT EXISTS throughout: re-runs are safe.

-- 1. Milestones carry an amount and payment state.
alter table public.project_milestones
	add column if not exists amount_cents integer
		check (amount_cents is null or amount_cents > 0),
	add column if not exists paid_at timestamptz;

comment on column public.project_milestones.amount_cents is
	'Agreed price for this milestone in cents. The milestone invoice is always issued for exactly this amount. Null = checklist milestone (no payment gating).';
comment on column public.project_milestones.paid_at is
	'Set atomically when the milestone invoice is paid.';

-- 2. Explicit file -> milestone assignment. At most one milestone per file;
-- the studio assigns it, nothing is inferred.
alter table public.project_files
	add column if not exists milestone_id uuid
		references public.project_milestones(id) on delete set null;

create index if not exists project_files_milestone_id_idx
	on public.project_files (milestone_id);

comment on column public.project_files.milestone_id is
	'Explicit assignment to a milestone. Only that milestone''s paid invoice releases this file.';

-- 3. Invoices can target a milestone.
alter table public.invoices
	add column if not exists milestone_id uuid
		references public.project_milestones(id) on delete set null;

create index if not exists invoices_milestone_id_idx
	on public.invoices (milestone_id);

comment on column public.invoices.milestone_id is
	'When set, paying this invoice releases the milestone''s files (and only those). Null = general invoice.';

-- 3b. One active invoice per milestone. A milestone that already has a live
-- (sent/overdue) invoice cannot be invoiced again until that one is paid or
-- voided. Partial index: paid/void/draft rows never collide, so re-invoicing
-- after a void stays possible. This is the race-proof backstop; the app
-- checks first and returns the friendly error.
create unique index if not exists invoices_active_milestone_uidx
	on public.invoices (milestone_id)
	where milestone_id is not null
	  and status in ('sent', 'overdue');

-- 3c. Same-project guard: a file's milestone must belong to the file's
-- project. FKs alone can't prove this; the trigger can.
create or replace function public.check_file_milestone_project()
returns trigger
language plpgsql
as $$
begin
	if new.milestone_id is not null
	   and not exists (
		select 1
		  from public.project_milestones m
		 where m.id = new.milestone_id
		   and m.project_id = new.project_id
	   ) then
		raise exception 'file milestone % is not on project %', new.milestone_id, new.project_id;
	end if;
	return new;
end;
$$;

drop trigger if exists trg_file_milestone_project on public.project_files;
create trigger trg_file_milestone_project
	before insert or update of milestone_id, project_id on public.project_files
	for each row execute function public.check_file_milestone_project();

-- 3d. Milestone invoice integrity, enforced at the row: the milestone must be
-- on the invoice's project, must carry an amount, must not already be paid,
-- and the invoice amount must equal the milestone amount exactly. Column-
-- scoped so the payment RPC's status-only updates never fire it.
create or replace function public.check_invoice_milestone()
returns trigger
language plpgsql
as $$
declare
	v_amount_cents integer;
	v_project_id uuid;
	v_paid_at timestamptz;
begin
	if new.milestone_id is null then
		return new;
	end if;

	select m.amount_cents, m.project_id, m.paid_at
	  into v_amount_cents, v_project_id, v_paid_at
	  from public.project_milestones m
	 where m.id = new.milestone_id;
	if not found then
		raise exception 'invoice milestone % does not exist', new.milestone_id;
	end if;
	if v_project_id is distinct from new.project_id then
		raise exception 'invoice milestone % is not on project %', new.milestone_id, new.project_id;
	end if;
	if v_paid_at is not null then
		raise exception 'milestone % is already paid', new.milestone_id;
	end if;
	if v_amount_cents is null then
		raise exception 'milestone % has no amount — set one before invoicing', new.milestone_id;
	end if;
	if new.amount_cents is distinct from v_amount_cents then
		raise exception 'invoice amount % must equal milestone amount %',
			new.amount_cents, v_amount_cents;
	end if;
	return new;
end;
$$;

drop trigger if exists trg_invoice_milestone on public.invoices;
create trigger trg_invoice_milestone
	before insert or update of milestone_id, amount_cents, project_id on public.invoices
	for each row execute function public.check_invoice_milestone();

-- 3e. Atomic milestone creation with the tier cap enforced INSIDE the
-- transaction. The project row is locked first, so two concurrent inserts
-- serialize instead of both passing a count check. Unknown plans fail
-- closed to the Solo cap.
create or replace function public.create_project_milestone(
	p_project_id uuid,
	p_title text,
	p_amount_cents integer,
	p_due_date date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
	v_agency_id uuid;
	v_plan text;
	v_cap integer;
	v_count integer;
	v_id uuid;
begin
	if p_title is null or btrim(p_title) = '' then
		raise exception 'milestone title is required';
	end if;
	if p_amount_cents is not null and p_amount_cents <= 0 then
		raise exception 'milestone amount must be greater than zero';
	end if;

	-- Serialize milestone creation per project: count-then-insert is only
	-- safe behind this lock.
	select pr.agency_id into v_agency_id
	  from public.projects pr
	 where pr.id = p_project_id
	 for update;
	if not found then
		raise exception 'project % not found', p_project_id;
	end if;

	select u.plan into v_plan
	  from public.users u
	 where u.id = v_agency_id;

	v_cap := case v_plan
		when 'solo' then 3
		when 'studio' then 10
		when 'whitelabel' then null
		else 3  -- unknown plan: fail closed to the Solo cap
	end;

	if v_cap is not null then
		select count(*) into v_count
		  from public.project_milestones m
		 where m.project_id = p_project_id;
		if v_count >= v_cap then
			raise exception 'MILESTONE_CAP_EXCEEDED: plan % allows % milestones per project',
				coalesce(v_plan, 'unknown'), v_cap;
		end if;
	end if;

	insert into public.project_milestones (project_id, title, status, amount_cents, due_date)
	values (p_project_id, btrim(p_title), 'pending', p_amount_cents, p_due_date)
	returning id into v_id;

	return v_id;
end;
$$;

revoke all on function public.create_project_milestone(uuid, text, integer, date) from public;
grant execute on function public.create_project_milestone(uuid, text, integer, date) to service_role;

comment on function public.create_project_milestone(uuid, text, integer, date) is
	'Atomic milestone creation with the per-plan cap enforced behind a project row lock. Raises MILESTONE_CAP_EXCEEDED when the plan''s cap is reached.';

-- 4. Extend the atomic payment RPC with milestone-aware release.
-- Same signature, same return shape, same idempotency: the event claim,
-- invoice lock, amount validation and status guard are untouched. Only the
-- release step changes: scoped to the invoice's milestone when present.
-- The 012 messaging fix is preserved: the invoice_paid line is conditional
-- on what actually released, with milestone context appended.
create or replace function public.apply_invoice_payment(
	p_event_id text,
	p_event_type text,
	p_invoice_id uuid,
	p_project_id uuid,
	p_connected_account_id text,
	p_amount_cents integer,
	p_payment_intent_id text,
	p_application_fee_cents integer
)
returns table (claimed boolean, already_paid boolean, released_count integer, file_names text[])
language plpgsql
security definer
set search_path = public
as $$
declare
	v_status text;
	v_amount_cents integer;
	v_connected_account_id text;
	v_milestone_id uuid;
	v_milestone_title text;
	v_scope_text text := '';
	v_now timestamptz := now();
	v_count integer := 0;
	v_names text[] := array[]::text[];
begin
	-- 1. Claim the event id. A duplicate delivery (or a concurrent worker)
	-- finds its id already here and becomes a cheap no-op. The claim is part
	-- of THIS transaction: if anything below fails, the claim rolls back too.
	insert into public.processed_stripe_events (event_id, type)
	values (p_event_id, p_event_type)
	on conflict (event_id) do nothing;
	if not found then
		return query select false, false, 0, array[]::text[];
		return;
	end if;

	-- 2. Lock the invoice row and re-validate inside the transaction.
	select i.status, i.amount_cents, i.stripe_connected_account_id, i.milestone_id
	  into v_status, v_amount_cents, v_connected_account_id, v_milestone_id
	  from public.invoices i
	 where i.id = p_invoice_id
	   and i.project_id = p_project_id
	 for update;
	if not found then
		raise exception 'invoice % not found on project %', p_invoice_id, p_project_id;
	end if;
	if v_amount_cents is distinct from p_amount_cents then
		raise exception 'amount mismatch on invoice %: invoiced %, paid %',
			p_invoice_id, v_amount_cents, p_amount_cents;
	end if;
	if p_connected_account_id is not null
	   and v_connected_account_id is distinct from p_connected_account_id then
		raise exception 'connected account mismatch on invoice %', p_invoice_id;
	end if;
	if v_status = 'paid' then
		return query select true, true, 0, array[]::text[];
		return;
	end if;
	if v_status not in ('sent', 'overdue') then
		raise exception 'invoice % cannot transition from % to paid', p_invoice_id, v_status;
	end if;

	-- 2b. When the invoice targets a milestone, the milestone must belong to
	-- this project. A cross-project milestone id is a data bug, not a release.
	if v_milestone_id is not null then
		select m.title into v_milestone_title
		  from public.project_milestones m
		 where m.id = v_milestone_id
		   and m.project_id = p_project_id;
		if not found then
			raise exception 'invoice % targets milestone % not on project %',
				p_invoice_id, v_milestone_id, p_project_id;
		end if;
		v_scope_text := format(' (milestone: %s)', v_milestone_title);
	end if;

	-- 3. Mark the invoice paid (guarded: only if still unpaid).
	update public.invoices
	   set status = 'paid',
	       paid_at = v_now,
	       stripe_payment_intent_id = p_payment_intent_id,
	       application_fee_cents = p_application_fee_cents
	 where id = p_invoice_id
	   and status <> 'paid';

	-- 4. Release the locked vault files in ONE statement (no select-then-update
	-- gap), scoped by milestone:
	--   milestone invoice -> that milestone's files only;
	--   general invoice   -> unassigned files only (never a milestone's files).
	with released as (
		update public.project_files
		   set released_at = v_now,
		       released_by = null
		 where project_id = p_project_id
		   and is_vault = true
		   and released_at is null
		   and (
		         (v_milestone_id is not null and milestone_id = v_milestone_id)
		      or (v_milestone_id is null and milestone_id is null)
		       )
		returning file_name
	)
	select count(*), coalesce(array_agg(r.file_name), array[]::text[])
	  into v_count, v_names
	  from released r;

	-- 4b. Stamp the milestone paid when its invoice lands.
	if v_milestone_id is not null then
		update public.project_milestones
		   set paid_at = v_now
		 where id = v_milestone_id
		   and paid_at is null;
	end if;

	-- 5. Activity trail, same transaction. The invoice_paid line is
	-- conditional on what actually released (012 lesson): it must never
	-- claim a release that didn't happen.
	insert into public.project_activities (project_id, action_type, description)
	values (
		p_project_id,
		'invoice_paid',
		case
			when v_count > 0 then
				format(
					'Invoice paid — releasing %s locked file%s%s.',
					v_count,
					case when v_count = 1 then '' else 's' end,
					v_scope_text
				)
			else
				format('Invoice paid — no locked files to release%s.', v_scope_text)
		end
	);

	if v_count > 0 then
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'vault_release',
			format(
				'Invoice paid — released %s locked file%s automatically%s',
				v_count,
				case when v_count = 1 then '' else 's' end,
				v_scope_text
			)
		);
	end if;

	return query select true, false, v_count, v_names;
end;
$$;

revoke all on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) from public;
grant execute on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) to service_role;

comment on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) is
	'Atomic invoice payment: claim event + mark paid + milestone-scoped vault release + activity trail. v014: milestone-aware release; supersedes the 012 messaging fix (preserved).';

-- 5. Reconciliation: the safety net behind the webhook.
-- Finds paid milestone invoices whose files are STILL locked (webhook missed,
-- crashed mid-flight, or the RPC predates this migration) and releases them,
-- plus milestones whose paid invoice never stamped paid_at. Idempotent:
-- re-running fixes nothing twice.
-- Dry-run mode (p_dry_run = true) reports without writing, for the admin view.
create or replace function public.reconcile_paid_unreleased(p_dry_run boolean default true)
returns table (invoice_id uuid, milestone_id uuid, stuck_files integer, fixed boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
	v_now timestamptz := now();
begin
	-- Temp table (not a CTE): the fix-up statements below need to see the
	-- stuck set too. Dropped at commit.
	drop table if exists _stuck;
	create temp table _stuck on commit drop as
	select i.id as inv_id,
	       i.project_id as proj_id,
	       i.milestone_id as ms_id,
	       (select count(*)
	          from public.project_files f
	         where f.project_id = i.project_id
	           and f.is_vault = true
	           and f.released_at is null
	           and f.milestone_id = i.milestone_id)::integer as n
	  from public.invoices i
	 where i.status = 'paid'
	   and i.milestone_id is not null
	   and (
	         -- stuck files behind a paid milestone invoice, or
	         exists (
	           select 1
	             from public.project_files f
	            where f.project_id = i.project_id
	              and f.is_vault = true
	              and f.released_at is null
	              and f.milestone_id = i.milestone_id
	         )
	         -- a paid invoice whose milestone was never stamped paid
	         or not exists (
	           select 1
	             from public.project_milestones m
	            where m.id = i.milestone_id
	              and m.paid_at is not null
	         )
	       );

	if not p_dry_run then
		update public.project_files f
		   set released_at = v_now
		  from _stuck s
		 where f.project_id = s.proj_id
		   and f.is_vault = true
		   and f.released_at is null
		   and f.milestone_id = s.ms_id;

		update public.project_milestones m
		   set paid_at = v_now
		  from (select distinct ms_id from _stuck) s
		 where m.id = s.ms_id
		   and m.paid_at is null;

		-- One activity row per project, even with several stuck invoices.
		insert into public.project_activities (project_id, action_type, description)
		select distinct s.proj_id, 'vault_release',
		       'Reconciliation — released files for a paid milestone invoice.'
		  from _stuck s;
	end if;

	return query
	select s.inv_id, s.ms_id, s.n, not p_dry_run
	  from _stuck s
	 order by s.inv_id;
end;
$$;

revoke all on function public.reconcile_paid_unreleased(boolean) from public;
grant execute on function public.reconcile_paid_unreleased(boolean) to service_role;

comment on function public.reconcile_paid_unreleased(boolean) is
	'Safety net: releases files stuck behind paid milestone invoices and stamps unstamped milestones. Dry-run by default; pass false to fix.';
