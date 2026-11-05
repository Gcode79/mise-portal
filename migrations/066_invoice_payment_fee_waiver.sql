-- 066: the late-fee waiver moves inside apply_invoice_payment
-- (Pass 2A finding W1, 2026-11-04).
--
-- The classifiers compared the paid amount with the fee-inclusive
-- invoice total and dropped fee-race payments as "amount mismatch"
-- before this function ever ran; the handler's own waiver was a
-- separate, non-atomic update. Now the waiver is decided and
-- applied here, under the invoice row lock, in the same
-- transaction as the payment — only when the invoice is still
-- open for payment (sent/overdue) and the paid amount matches the
-- exact fee-race shape (fee > 0, paid = amount - fee).
--
-- Same signature as 021 (no drop needed); body carried forward
-- from 021 with the waiver step and the amount check moved after
-- the status gate so the waiver is evaluated first. Grants
-- re-stated at the 024/025 end state.

-- 3. apply_invoice_payment, carried forward from 019 with the invoice stamp.
-- v021: release stamps released_by_invoice_id so refunds can re-lock
-- precisely the files this payment released.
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
	v_late_fee_cents integer;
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
	select i.status, i.amount_cents, i.stripe_connected_account_id, i.milestone_id, i.late_fee_cents
	  into v_status, v_amount_cents, v_connected_account_id, v_milestone_id, v_late_fee_cents
	  from public.invoices i
	 where i.id = p_invoice_id
	   and i.project_id = p_project_id
	 for update;
	if not found then
		raise exception 'invoice % not found on project %', p_invoice_id, p_project_id;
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

	-- 2a. Fee-race waiver (066, W1): the dunning sweep may have
	-- applied the late fee AFTER the client was quoted but BEFORE
	-- they paid. The paid amount is the quote they agreed to. When
	-- the row — locked, current — shows the exact fee-race shape
	-- (fee above zero, paid = amount - fee) and the invoice is
	-- still open for payment (the status gate above), waive the
	-- fee HERE, inside the payment transaction, so the waiver and
	-- the payment commit atomically. (The pre-066 handler attempted
	-- this waiver as a separate non-atomic update and the
	-- classifiers dropped the payment before ever reaching it.)
	if coalesce(v_late_fee_cents, 0) > 0
	   and p_amount_cents = v_amount_cents - v_late_fee_cents then
		update public.invoices
		   set amount_cents = p_amount_cents,
		       late_fee_cents = 0
		 where id = p_invoice_id;
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'late_fee_waived',
			format(
				'Late fee of $%s waived — the client completed checkout for the pre-fee amount before the fee landed. Invoice paid in full at $%s.',
				to_char(v_late_fee_cents / 100.0, 'FM999999990.00'),
				to_char(p_amount_cents / 100.0, 'FM999999990.00')
			)
		);
		v_amount_cents := p_amount_cents;
		v_late_fee_cents := 0;
	end if;

	if v_amount_cents is distinct from p_amount_cents then
		raise exception 'amount mismatch on invoice %: invoiced %, paid %',
			p_invoice_id, v_amount_cents, p_amount_cents;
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
	-- v021: stamp released_by_invoice_id for precise refund re-lock.
	with released as (
		update public.project_files
		   set released_at = v_now,
		       released_by = null,
		       released_by_invoice_id = p_invoice_id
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

revoke all on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) from public, anon, authenticated;
grant execute on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) to service_role;

comment on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) is
	'Atomic invoice payment: claim event + mark paid + milestone-scoped vault release + activity trail. v066: the late-fee waiver is applied inside this transaction under the row lock, only for an open (sent/overdue) invoice showing the exact fee-race shape; supersedes the 021 body.';
