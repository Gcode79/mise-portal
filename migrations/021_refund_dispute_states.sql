-- 021: refund and dispute lifecycle for client invoices.
--
-- Gap closed: the Connect webhook previously had no handler for
-- charge.refunded or charge.dispute.*. A refunded invoice stayed 'paid' and
-- released, with no paper trail, no notifications, and no way to re-lock the
-- files that payment had released.
--
-- 1. Widen the invoices.status CHECK: add 'refunded' and 'disputed'.
-- 2. Add project_files.released_by_invoice_id (uuid, nullable, FK to
--    invoices): stamps which invoice's payment released a file, so a refund
--    or a lost dispute can re-lock PRECISELY the files that payment
--    released — never another invoice's files. Files released before this
--    migration keep a NULL stamp and are NOT auto re-locked (documented in
--    the refund RPC below); the studio reconciles those manually.
-- 3. Recreate apply_invoice_payment (carries forward 014/019 behavior,
--    including the trash exclusion) and stamp released_by_invoice_id on the
--    release.
-- 4. New apply_invoice_refund(): claim event; a FULL refund on a paid
--    invoice flips status to 'refunded', re-locks exactly the files that
--    invoice released, and writes the activity trail. A PARTIAL refund
--    records activity but leaves the invoice paid (the remaining balance
--    is still owed and the files stay released).
-- 5. New apply_invoice_dispute(): claim event; paid -> disputed on created,
--    disputed -> paid on won, disputed/paid -> refunded (+ precise re-lock)
--    on lost.
--
-- NOTE: the webhook calls these RPCs defensively. If this migration has not
-- been applied yet, the code degrades to a paper-trail + email path instead
-- of crashing (undefined_function is caught and logged loudly).

-- 1. Widen the status check. The inline CHECK from 006 is auto-named
-- invoices_status_check ({table}_{column}_check).
alter table public.invoices drop constraint if exists invoices_status_check;
alter table public.invoices
	add constraint invoices_status_check
	check (status in ('draft', 'sent', 'paid', 'overdue', 'void', 'refunded', 'disputed'));

-- 2. Attribution column for precise re-lock.
alter table public.project_files
	add column if not exists released_by_invoice_id uuid
		references public.invoices(id) on delete set null;

comment on column public.project_files.released_by_invoice_id is
	'The invoice whose payment released this file. Set by apply_invoice_payment; cleared when a refund or lost dispute re-locks the file. NULL for files released before migration 021.';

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

revoke all on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) from public;
grant execute on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) to service_role;

comment on function public.apply_invoice_payment(text, text, uuid, uuid, text, integer, text, integer) is
	'Atomic invoice payment: claim event + mark paid + milestone-scoped vault release + activity trail. v019: release skips trashed files (deleted_at is null); v021: release stamps released_by_invoice_id for precise refund re-lock; supersedes 014.';

-- 4. Refund RPC.
create or replace function public.apply_invoice_refund(
	p_event_id text,
	p_event_type text,
	p_invoice_id uuid,
	p_project_id uuid,
	p_amount_refunded_cents integer,
	p_amount_total_cents integer
)
returns table (claimed boolean, transitioned boolean, relocked_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
	v_status text;
	v_amount_cents integer;
	v_now timestamptz := now();
	v_count integer := 0;
	v_full boolean;
begin
	-- 1. Claim the event id (same transactional pattern as payment).
	insert into public.processed_stripe_events (event_id, type)
	values (p_event_id, p_event_type)
	on conflict (event_id) do nothing;
	if not found then
		return query select false, false, 0;
		return;
	end if;

	-- 2. Lock the invoice and validate the charge belongs to it.
	select i.status, i.amount_cents
	  into v_status, v_amount_cents
	  from public.invoices i
	 where i.id = p_invoice_id
	   and i.project_id = p_project_id
	 for update;
	if not found then
		raise exception 'invoice % not found on project %', p_invoice_id, p_project_id;
	end if;
	if v_amount_cents is distinct from p_amount_total_cents then
		raise exception 'amount mismatch on invoice %: invoiced %, charge total %',
			p_invoice_id, v_amount_cents, p_amount_total_cents;
	end if;

	v_full := p_amount_refunded_cents >= v_amount_cents;

	if not v_full then
		-- Partial refund: the remaining balance is still owed and the files
		-- stay released. Record the paper trail, change nothing.
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'refund_partial',
			format(
				'Partial refund of $%s on the $%s invoice — invoice stays paid, files stay released.',
				to_char(p_amount_refunded_cents / 100.0, 'FM999999990.00'),
				to_char(v_amount_cents / 100.0, 'FM999999990.00')
			)
		);
		return query select true, false, 0;
		return;
	end if;

	if v_status = 'refunded' then
		-- Re-delivery of an already-processed full refund.
		return query select true, false, 0;
		return;
	end if;
	if v_status <> 'paid' then
		raise exception 'invoice % cannot transition from % to refunded', p_invoice_id, v_status;
	end if;

	-- 3. Mark refunded (guarded).
	update public.invoices
	   set status = 'refunded'
	 where id = p_invoice_id
	   and status = 'paid';

	-- 4. Re-lock PRECISELY the files this invoice's payment released, via
	-- the v021 stamp. Files released before migration 021 carry a NULL
	-- stamp and are deliberately NOT touched here — the studio reconciles
	-- those manually (the owner email says so). Never re-lock another
	-- invoice's files.
	with relocked as (
		update public.project_files
		   set released_at = null,
		       released_by = null,
		       released_by_invoice_id = null
		 where released_by_invoice_id = p_invoice_id
		   and deleted_at is null
		returning file_name
	)
	select count(*) into v_count from relocked r;

	-- 5. Activity trail. Honest about what the re-lock can and cannot do:
	-- files already downloaded by the client cannot be un-downloaded.
	insert into public.project_activities (project_id, action_type, description)
	values (
		p_project_id,
		'invoice_refunded',
		format(
			'Invoice fully refunded ($%s) — status set to refunded.',
			to_char(v_amount_cents / 100.0, 'FM999999990.00')
		)
	);

	if v_count > 0 then
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'vault_relock',
			format(
				'Refund — re-locked %s file%s released by this invoice. Files already downloaded cannot be un-downloaded.',
				v_count,
				case when v_count = 1 then '' else 's' end
			)
		);
	end if;

	return query select true, true, v_count;
end;
$$;

revoke all on function public.apply_invoice_refund(text, text, uuid, uuid, integer, integer) from public;
grant execute on function public.apply_invoice_refund(text, text, uuid, uuid, integer, integer) to service_role;

comment on function public.apply_invoice_refund(text, text, uuid, uuid, integer, integer) is
	'Atomic invoice refund: claim event + paid->refunded + precise vault re-lock via released_by_invoice_id + activity trail. Partial refunds record activity only.';

-- 5. Dispute RPC.
create or replace function public.apply_invoice_dispute(
	p_event_id text,
	p_event_type text,
	p_invoice_id uuid,
	p_project_id uuid,
	p_dispute_outcome text -- 'created' | 'won' | 'lost'
)
returns table (claimed boolean, transitioned boolean, relocked_count integer, new_status text)
language plpgsql
security definer
set search_path = public
as $$
declare
	v_status text;
	v_amount_cents integer;
	v_now timestamptz := now();
	v_count integer := 0;
begin
	-- 1. Claim the event id.
	insert into public.processed_stripe_events (event_id, type)
	values (p_event_id, p_event_type)
	on conflict (event_id) do nothing;
	if not found then
		return query select false, false, 0, null::text;
		return;
	end if;

	-- 2. Lock the invoice.
	select i.status, i.amount_cents
	  into v_status, v_amount_cents
	  from public.invoices i
	 where i.id = p_invoice_id
	   and i.project_id = p_project_id
	 for update;
	if not found then
		raise exception 'invoice % not found on project %', p_invoice_id, p_project_id;
	end if;

	if p_dispute_outcome = 'created' then
		if v_status = 'disputed' then
			return query select true, false, 0, 'disputed';
			return;
		end if;
		if v_status <> 'paid' then
			raise exception 'invoice % cannot transition from % to disputed', p_invoice_id, v_status;
		end if;
		-- Funds are contested, not yet pulled: mark disputed, do NOT re-lock.
		-- Re-locking on every opened dispute would let a client freeze a
		-- studio's deliverables with a frivolous claim.
		update public.invoices set status = 'disputed'
		 where id = p_invoice_id and status = 'paid';
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'invoice_disputed',
			format(
				'Payment dispute opened on the $%s invoice — status set to disputed. Funds are contested; files stay released until the dispute resolves.',
				to_char(v_amount_cents / 100.0, 'FM999999990.00')
			)
		);
		return query select true, true, 0, 'disputed';
		return;
	end if;

	if p_dispute_outcome = 'won' then
		if v_status = 'paid' then
			-- Dispute closed as won without the created event being seen
			-- (event ordering). Nothing to change.
			return query select true, false, 0, 'paid';
			return;
		end if;
		if v_status <> 'disputed' then
			raise exception 'invoice % cannot resolve a won dispute from %', p_invoice_id, v_status;
		end if;
		update public.invoices set status = 'paid'
		 where id = p_invoice_id and status = 'disputed';
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'dispute_won',
			format(
				'Payment dispute on the $%s invoice was won — invoice back to paid.',
				to_char(v_amount_cents / 100.0, 'FM999999990.00')
			)
		);
		return query select true, true, 0, 'paid';
		return;
	end if;

	if p_dispute_outcome = 'lost' then
		if v_status = 'refunded' then
			return query select true, false, 0, 'refunded';
			return;
		end if;
		if v_status not in ('disputed', 'paid') then
			raise exception 'invoice % cannot resolve a lost dispute from %', p_invoice_id, v_status;
		end if;
		-- Lost dispute = money pulled: same terminal handling as a full
		-- refund, including the precise re-lock.
		update public.invoices set status = 'refunded'
		 where id = p_invoice_id and status in ('disputed', 'paid');
		with relocked as (
			update public.project_files
			   set released_at = null,
			       released_by = null,
			       released_by_invoice_id = null
			 where released_by_invoice_id = p_invoice_id
			   and deleted_at is null
			returning file_name
		)
		select count(*) into v_count from relocked r;
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'dispute_lost',
			format(
				'Payment dispute on the $%s invoice was lost — invoice set to refunded%s.',
				to_char(v_amount_cents / 100.0, 'FM999999990.00'),
				case when v_count > 0 then format(', %s file%s re-locked', v_count, case when v_count = 1 then '' else 's' end) else '' end
			)
		);
		return query select true, true, v_count, 'refunded';
		return;
	end if;

	raise exception 'unknown dispute outcome: %', p_dispute_outcome;
end;
$$;

revoke all on function public.apply_invoice_dispute(text, text, uuid, uuid, text) from public;
grant execute on function public.apply_invoice_dispute(text, text, uuid, uuid, text) to service_role;

comment on function public.apply_invoice_dispute(text, text, uuid, uuid, text) is
	'Atomic dispute lifecycle: paid->disputed on created (no re-lock), disputed->paid on won, disputed/paid->refunded + precise re-lock on lost.';
