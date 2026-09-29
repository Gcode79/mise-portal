-- 012_invoice_payment_rpc_messaging.sql
--
-- STATUS: PENDING — needs Joshua's explicit approval before applying via
-- the Supabase Dashboard SQL editor (remote migration).
--
-- Fixes the activity trail in apply_invoice_payment() so it can never claim
-- a release that didn't happen.
--
-- Root cause (found 2026-09-29 during the first live payment): the
-- 'invoice_paid' activity row said "releasing locked files" unconditionally,
-- even when the bulk vault release matched zero rows (the file had been
-- uploaded through the dashboard route, which never set is_vault = true).
-- The client paid $400, the activity claimed a release, nothing released.
--
-- Change: the 'invoice_paid' description is now conditional on v_count.
--   v_count > 0  -> 'Invoice paid — releasing N locked file(s).'
--   v_count = 0  -> 'Invoice paid — no locked files to release.'
-- The separate 'vault_release' row (with the exact count) is unchanged.
--
-- CREATE OR REPLACE: re-runs are safe. No schema change, no data change.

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
		-- Duplicate delivery: this exact event was already handled. It says
		-- nothing about the invoice's payment state, so already_paid=false.
		return query select false, false, 0, array[]::text[];
		return;
	end if;

	-- 2. Lock the invoice row and re-validate inside the transaction.
	select i.status, i.amount_cents, i.stripe_connected_account_id
	  into v_status, v_amount_cents, v_connected_account_id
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
		-- Lost a race with a concurrent worker that already marked it paid.
		return query select true, true, 0, array[]::text[];
		return;
	end if;
	if v_status not in ('sent', 'overdue') then
		raise exception 'invoice % cannot transition from % to paid', p_invoice_id, v_status;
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
	-- gap), so concurrent releasers cannot double-count or mis-report.
	with released as (
		update public.project_files
		   set released_at = v_now,
		       released_by = null
		 where project_id = p_project_id
		   and is_vault = true
		   and released_at is null
		returning file_name
	)
	select count(*), coalesce(array_agg(r.file_name), array[]::text[])
	  into v_count, v_names
	  from released r;

	-- 5. Activity trail, same transaction. The description is conditional on
	-- what actually released: it must never claim a release that didn't
	-- happen (2026-09-29 incident: unconditional "releasing locked files"
	-- with v_count = 0 after a $400 payment).
	insert into public.project_activities (project_id, action_type, description)
	values (
		p_project_id,
		'invoice_paid',
		case
			when v_count > 0 then
				format(
					'Invoice paid — releasing %s locked file%s.',
					v_count,
					case when v_count = 1 then '' else 's' end
				)
			else
				'Invoice paid — no locked files to release.'
		end
	);

	if v_count > 0 then
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'vault_release',
			format(
				'Invoice paid — released %s locked file%s automatically',
				v_count,
				case when v_count = 1 then '' else 's' end
			)
		);
	end if;

	return query select true, false, v_count, v_names;
end;
$$;

revoke all on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) from public;
grant execute on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) to service_role;

comment on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) is
	'Atomic invoice payment: claim event + mark paid + release vault files + activity trail. v012: invoice_paid message is conditional on released_count.';
