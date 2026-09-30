-- 019: exclude trashed files from the payment release paths.
--
-- Migration 018 added public.project_files.deleted_at (soft-delete / Trash).
-- The app filters trashed rows everywhere, but the two release paths below
-- did not: apply_invoice_payment() (014) and reconcile_paid_unreleased()
-- (014) would set released_at on a file sitting in Trash. A later restore
-- would then expose the file to the client as "released" even though the
-- studio had deliberately trashed it before payment.
--
-- This migration re-creates both functions with an added `deleted_at is null`
-- predicate on every project_files scan. No signature changes, no data
-- backfill needed (released trashed rows, if any exist, keep their state —
-- restoring them is a deliberate studio action either way).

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
	-- v019: never release a file sitting in Trash (deleted_at is null).
	with released as (
		update public.project_files
		   set released_at = v_now,
		       released_by = null
		 where project_id = p_project_id
		   and is_vault = true
		   and released_at is null
		   and deleted_at is null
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
	'Atomic invoice payment: claim event + mark paid + milestone-scoped vault release + activity trail. v019: release skips trashed files (deleted_at is null); supersedes 014.';

-- Reconciliation: same trash exclusion on the stuck-file scan and fix-up.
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
	           and f.deleted_at is null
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
	              and f.deleted_at is null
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
		   and f.deleted_at is null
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
	'Safety net: releases files stuck behind paid milestone invoices and stamps unstamped milestones. v019: stuck-file scan skips trashed files. Dry-run by default; pass false to fix.';
