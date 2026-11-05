-- 065: bind refunds and disputes to the charge that actually paid
-- the invoice (Pass 2A findings W2 + W3, 2026-11-04).
--
-- W2: apply_invoice_refund / apply_invoice_dispute previously
-- resolved the invoice from PaymentIntent metadata alone and never
-- compared the charge's payment intent against
-- invoices.stripe_payment_intent_id. A refund or lost dispute on a
-- DUPLICATE charge (same metadata, same amount) flipped the
-- genuinely paid invoice to refunded and re-locked its files.
--
-- W3: both functions raised on non-transitionable invoice states,
-- so a refund against (e.g.) a void invoice 500-looped on Stripe
-- retries until the event was lost with no record.
--
-- Signature change, done explicitly: in Postgres a different
-- argument list is a SECOND function, not a replacement — the old
-- signatures are DROPPED first so exactly one signature per name
-- survives, then the new ones are created and hardened to the
-- 024/025 end state (revoke public + anon + authenticated, grant
-- service_role only).
--
-- Deploy note: once this migration applies, the pre-fix handler's
-- refund/dispute calls name a dropped signature and fail; events
-- are delayed (the handler's missing-RPC fallback records a paper
-- trail where it catches it, and Stripe retries the rest) until
-- the new handler ships. Migration and handler deploy in one
-- motion — see the fix packet.
--
-- PI binding outcomes, evaluated inside the transaction after the
-- row lock, before any state change:
--   stored PI matches the charge's PI  -> existing behavior
--   stored PI differs (or caller passes NULL)
--     -> 'nonpaying_charge': claim, activity, NO transition
--   stored PI is NULL (invoice predates PI recording)
--     -> 'unmatched_legacy': claim, activity, NO transition; a
--        human reconciles — the system never guesses
-- The functions return a `notice` column so the handler can alert
-- the owner for exactly these cases (and for the W3 soft path).
--
-- W3 soft path: only the enumerated expected non-transitionable
-- states record + return claimed. Real database errors and
-- unexpected failures still raise.

-- ----------------------------------------------------------------
-- Refund
-- ----------------------------------------------------------------
drop function if exists public.apply_invoice_refund(text, text, uuid, uuid, integer, integer);

create or replace function public.apply_invoice_refund(
	p_event_id text,
	p_event_type text,
	p_invoice_id uuid,
	p_project_id uuid,
	p_amount_refunded_cents integer,
	p_amount_total_cents integer,
	p_payment_intent_id text default null
)
returns table (claimed boolean, transitioned boolean, relocked_count integer, notice text)
language plpgsql
security definer
set search_path = public
as $$
declare
	v_status text;
	v_amount_cents integer;
	v_paid_by_pi text;
	v_now timestamptz := now();
	v_count integer := 0;
	v_full boolean;
begin
	-- 1. Claim the event id (same transactional pattern as payment).
	insert into public.processed_stripe_events (event_id, type)
	values (p_event_id, p_event_type)
	on conflict (event_id) do nothing;
	if not found then
		return query select false, false, 0, null::text;
		return;
	end if;

	-- 2. Lock the invoice row.
	select i.status, i.amount_cents, i.stripe_payment_intent_id
	  into v_status, v_amount_cents, v_paid_by_pi
	  from public.invoices i
	 where i.id = p_invoice_id
	   and i.project_id = p_project_id
	 for update;
	if not found then
		raise exception 'invoice % not found on project %', p_invoice_id, p_project_id;
	end if;

	-- 3. PI binding (W2). A legacy invoice has no stored PI and can
	-- never be matched — claim, record, transition nothing.
	if v_paid_by_pi is null then
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'refund_unmatched_legacy',
			format(
				'Refund of $%s arrived for this invoice, but the invoice has no recorded paying charge — the refund could not be matched to the paying charge. The invoice is unchanged. Reconcile manually in Stripe.',
				to_char(p_amount_refunded_cents / 100.0, 'FM999999990.00')
			)
		);
		return query select true, false, 0, 'unmatched_legacy'::text;
		return;
	end if;
	if p_payment_intent_id is null or p_payment_intent_id is distinct from v_paid_by_pi then
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'refund_on_nonpaying_charge',
			format(
				'A refund was applied in Stripe to a charge that did not pay this invoice (refunded payment intent %s, paying payment intent %s). The invoice stays paid and its files stay released — no state was changed.',
				coalesce(p_payment_intent_id, '(none supplied)'),
				v_paid_by_pi
			)
		);
		return query select true, false, 0, 'nonpaying_charge'::text;
		return;
	end if;

	-- 4. The charge is the paying charge: the amount must be its own.
	if v_amount_cents is distinct from p_amount_total_cents then
		raise exception 'amount mismatch on invoice %: invoiced %, charge total %',
			p_invoice_id, v_amount_cents, p_amount_total_cents;
	end if;

	v_full := p_amount_refunded_cents >= v_amount_cents;

	if not v_full then
		-- Partial refund: the remaining balance is still owed and the
		-- files stay released. Record the paper trail, change nothing.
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
		return query select true, false, 0, null::text;
		return;
	end if;

	if v_status = 'refunded' then
		-- Re-delivery of an already-processed full refund: quiet no-op.
		return query select true, false, 0, null::text;
		return;
	end if;
	if v_status <> 'paid' then
		-- W3 soft path: the enumerated expected states. Money moved in
		-- Stripe; record it, alert via notice, never raise.
		if v_status in ('draft', 'sent', 'overdue', 'void', 'disputed') then
			insert into public.project_activities (project_id, action_type, description)
			values (
				p_project_id,
				'refund_unprocessed',
				format(
					'Refund of $%s received on a %s invoice — the money moved in Stripe but the invoice cannot transition to refunded from %s. The invoice is unchanged. Reconcile manually in Stripe.',
					to_char(p_amount_refunded_cents / 100.0, 'FM999999990.00'),
					v_status,
					v_status
				)
			);
			return query select true, false, 0, 'soft_state'::text;
			return;
		end if;
		raise exception 'invoice % cannot transition from % to refunded', p_invoice_id, v_status;
	end if;

	-- 5. Mark refunded (guarded).
	update public.invoices
	   set status = 'refunded'
	 where id = p_invoice_id
	   and status = 'paid';

	-- 6. Re-lock PRECISELY the files this invoice's payment released
	-- (the v021 stamp). NULL-stamped files are not touched.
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

	-- 7. Activity trail.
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

	return query select true, true, v_count, null::text;
end;
$$;

revoke all on function public.apply_invoice_refund(text, text, uuid, uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.apply_invoice_refund(text, text, uuid, uuid, integer, integer, text) to service_role;

comment on function public.apply_invoice_refund(text, text, uuid, uuid, integer, integer, text) is
	'Atomic invoice refund with PI binding (065): the refund transitions the invoice only when the refunded charge is the charge that paid it. Non-paying charge -> refund_on_nonpaying_charge; legacy invoice without a stored PI -> refund_unmatched_legacy; expected non-transitionable states -> refund_unprocessed (soft path, notice returned). Partial refunds record activity only. Supersedes the 021 signature, which is dropped.';

-- ----------------------------------------------------------------
-- Dispute
-- ----------------------------------------------------------------
drop function if exists public.apply_invoice_dispute(text, text, uuid, uuid, text);

create or replace function public.apply_invoice_dispute(
	p_event_id text,
	p_event_type text,
	p_invoice_id uuid,
	p_project_id uuid,
	p_dispute_outcome text, -- 'created' | 'won' | 'lost'
	p_payment_intent_id text default null
)
returns table (claimed boolean, transitioned boolean, relocked_count integer, new_status text, notice text)
language plpgsql
security definer
set search_path = public
as $$
declare
	v_status text;
	v_amount_cents integer;
	v_paid_by_pi text;
	v_now timestamptz := now();
	v_count integer := 0;
begin
	-- 1. Claim the event id.
	insert into public.processed_stripe_events (event_id, type)
	values (p_event_id, p_event_type)
	on conflict (event_id) do nothing;
	if not found then
		return query select false, false, 0, null::text, null::text;
		return;
	end if;

	-- 2. Lock the invoice row.
	select i.status, i.amount_cents, i.stripe_payment_intent_id
	  into v_status, v_amount_cents, v_paid_by_pi
	  from public.invoices i
	 where i.id = p_invoice_id
	   and i.project_id = p_project_id
	 for update;
	if not found then
		raise exception 'invoice % not found on project %', p_invoice_id, p_project_id;
	end if;

	-- 3. An unknown outcome is a real error, never a soft path.
	if p_dispute_outcome not in ('created', 'won', 'lost') then
		raise exception 'unknown dispute outcome: %', p_dispute_outcome;
	end if;

	-- 4. PI binding (W2), same three outcomes as the refund path.
	if v_paid_by_pi is null then
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'dispute_unmatched_legacy',
			format(
				'A dispute (%s) arrived for this invoice, but the invoice has no recorded paying charge — the dispute could not be matched to the paying charge. The invoice is unchanged. Reconcile manually in Stripe.',
				p_dispute_outcome
			)
		);
		return query select true, false, 0, v_status, 'unmatched_legacy'::text;
		return;
	end if;
	if p_payment_intent_id is null or p_payment_intent_id is distinct from v_paid_by_pi then
		insert into public.project_activities (project_id, action_type, description)
		values (
			p_project_id,
			'dispute_on_nonpaying_charge',
			format(
				'A dispute (%s) was filed on a charge that did not pay this invoice (disputed payment intent %s, paying payment intent %s). The invoice is unchanged — no state was changed.',
				p_dispute_outcome,
				coalesce(p_payment_intent_id, '(none supplied)'),
				v_paid_by_pi
			)
		);
		return query select true, false, 0, v_status, 'nonpaying_charge'::text;
		return;
	end if;

	-- 5. Lifecycle, with the W3 soft path for expected states.
	if p_dispute_outcome = 'created' then
		if v_status = 'disputed' then
			return query select true, false, 0, 'disputed', null::text;
			return;
		end if;
		if v_status <> 'paid' then
			if v_status in ('draft', 'sent', 'overdue', 'void', 'refunded') then
				insert into public.project_activities (project_id, action_type, description)
				values (
					p_project_id,
					'dispute_unprocessed',
					format(
						'A dispute was opened on a %s invoice — funds are contested in Stripe but the invoice cannot be marked disputed from %s. The invoice is unchanged. Reconcile manually in Stripe.',
						v_status,
						v_status
					)
				);
				return query select true, false, 0, v_status, 'soft_state'::text;
				return;
			end if;
			raise exception 'invoice % cannot transition from % to disputed', p_invoice_id, v_status;
		end if;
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
		return query select true, true, 0, 'disputed', null::text;
		return;
	end if;

	if p_dispute_outcome = 'won' then
		if v_status = 'paid' then
			-- Won without the created event being seen (ordering).
			return query select true, false, 0, 'paid', null::text;
			return;
		end if;
		if v_status <> 'disputed' then
			if v_status in ('draft', 'sent', 'overdue', 'void', 'refunded') then
				insert into public.project_activities (project_id, action_type, description)
				values (
					p_project_id,
					'dispute_unprocessed',
					format(
						'A dispute on a %s invoice closed as won — the invoice was not in a disputed state, so nothing changed. Reconcile manually in Stripe if this is unexpected.',
						v_status
					)
				);
				return query select true, false, 0, v_status, 'soft_state'::text;
				return;
			end if;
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
		return query select true, true, 0, 'paid', null::text;
		return;
	end if;

	-- p_dispute_outcome = 'lost'
	if v_status = 'refunded' then
		return query select true, false, 0, 'refunded', null::text;
		return;
	end if;
	if v_status not in ('disputed', 'paid') then
		if v_status in ('draft', 'sent', 'overdue', 'void') then
			insert into public.project_activities (project_id, action_type, description)
			values (
				p_project_id,
				'dispute_unprocessed',
				format(
					'A dispute on a %s invoice was lost — the money was pulled in Stripe but the invoice cannot transition to refunded from %s. The invoice is unchanged. Reconcile manually in Stripe.',
					v_status,
					v_status
				)
			);
			return query select true, false, 0, v_status, 'soft_state'::text;
			return;
		end if;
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
	return query select true, true, v_count, 'refunded', null::text;
end;
$$;

revoke all on function public.apply_invoice_dispute(text, text, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.apply_invoice_dispute(text, text, uuid, uuid, text, text) to service_role;

comment on function public.apply_invoice_dispute(text, text, uuid, uuid, text, text) is
	'Atomic dispute lifecycle with PI binding (065): a dispute affects the invoice only when the disputed charge is the charge that paid it. Non-paying charge -> dispute_on_nonpaying_charge; legacy invoice without a stored PI -> dispute_unmatched_legacy; expected non-transitionable states -> dispute_unprocessed (soft path, notice returned); unknown outcomes still raise. Supersedes the 021 signature, which is dropped.';
