-- 007_invoice_payment_rpc.sql
--
-- STATUS: APPLIED 2026-09-29 via Supabase Dashboard SQL editor
-- (Mise-Project, project ref zhfpvkiqumzemknpfitp). Both RPCs verified live
-- in pg_proc. Do not re-run blindly; CREATE OR REPLACE makes re-runs safe
-- but the migration is recorded as applied.
--
-- Atomic, retry-safe invoice payment application.
--
-- Why this exists. The Connect webhook used to (1) claim the Stripe event
-- id in processed_stripe_events, then (2) mark the invoice paid and (3)
-- release the vault files, as separate statements. If step 2 or 3 failed
-- after step 1 committed, the Stripe retry found the claimed id and skipped
-- the event forever: a paid invoice with locked files and no recovery path.
-- This function does claim + mark-paid + release + activity trail in ONE
-- transaction. A failure rolls the claim back with it, so Stripe's retry
-- re-attempts the whole payment instead of being swallowed.
--
-- The caller (the webhook) still validates the Stripe payload first —
-- invoice exists, connected account matches, amount matches — and passes
-- the validated values in. The function re-checks the money-critical ones
-- (amount, account, status transition) against the locked row as defense
-- in depth against rows that changed between the check and the call.
--
-- Email stays OUTSIDE the transaction: the caller sends the client email
-- after the RPC commits, using the returned file_names. A failed send must
-- never roll back a payment.
--
-- Idempotency notes (verified by code review 2026-09-29):
--   * INSERT ... ON CONFLICT DO NOTHING leaves FOUND=false on conflict
--     (documented PostgreSQL behavior), so the duplicate-delivery branch
--     is reliable.
--   * A second, distinct event against an already-paid invoice IS claimed
--     permanently: the event was examined and classified, and retrying it
--     could never change the outcome. The caller logs it for review
--     (possible double charge -> manual refund), it is not retried.
--   * Duplicate deliveries of the SAME event return claimed=false and are
--     a pure no-op for the caller.
--
-- Security: SECURITY DEFINER with a locked search_path, EXECUTE granted
-- only to service_role — the same convention as the deny-all RLS tables
-- (server code only, never anon/authenticated).

-- Apply a verified invoice payment atomically.
-- Returns one row: (claimed, already_paid, released_count, file_names).
--   claimed=false      -> duplicate delivery; the event was already handled.
--   already_paid=true  -> invoice was already paid (lost a race); nothing moved.
-- Raises on anything else so the caller returns 5xx and Stripe retries.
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

	-- 5. Activity trail, same transaction.
	insert into public.project_activities (project_id, action_type, description)
	values (p_project_id, 'invoice_paid', 'Invoice paid — releasing locked files.');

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

-- Record a failed payment attempt: claim the event and log it atomically,
-- so a retry can neither lose the notice nor duplicate it.
create or replace function public.record_invoice_payment_failed(
	p_event_id text,
	p_event_type text,
	p_project_id uuid,
	p_invoice_id text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
	insert into public.processed_stripe_events (event_id, type)
	values (p_event_id, p_event_type)
	on conflict (event_id) do nothing;
	if not found then
		return false;
	end if;

	insert into public.project_activities (project_id, action_type, description)
	values (
		p_project_id,
		'invoice_payment_failed',
		'A payment attempt failed for invoice ' || left(p_invoice_id, 8) || '… — no files were released.'
	);
	return true;
end;
$$;

revoke all on function public.record_invoice_payment_failed(text, text, uuid, text) from public;
grant execute on function public.record_invoice_payment_failed(text, text, uuid, text) to service_role;
