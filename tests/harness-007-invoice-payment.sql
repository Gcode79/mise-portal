-- 007 TEST HARNESS — apply_invoice_payment / record_invoice_payment_failed
--
-- READ THIS BEFORE RUNNING:
--   1. Migration 007 MUST be applied first (it is NOT applied as of
--      2026-09-29 — needs Joshua's explicit approval).
--   2. Run in the Supabase SQL Editor as the postgres role (bypasses RLS).
--   3. The script wraps EVERYTHING in one transaction and ends with
--      ROLLBACK. No fixture or test data persists. Do NOT change the final
--      ROLLBACK to COMMIT.
--   4. It needs at least one real project row (for FK-safe fixtures). If
--      the database has no projects yet, create a test workspace first.
--
-- What it proves:
--   T1  happy path: claim -> paid -> files released -> activity trail
--   T2  duplicate delivery of the same event: (false,false) no-op
--   T3  second distinct event vs a paid invoice: (true,true), claimed
--   T4  amount mismatch: raises AND the claim rolls back (retry-safe)
--   T5  connected-account mismatch: raises AND the claim rolls back
--   T6  draft invoice: raises (no draft->paid transition), rolled back
--   T7  unknown invoice: raises, rolled back
--   T8  record_invoice_payment_failed: logs once, duplicate is a no-op
--
-- Any failed assertion raises EXCEPTION, which rolls the whole script
-- back. Success ends with "ALL 007 HARNESS TESTS PASSED" in the notices.

begin;

do $$
declare
	v_project_id uuid;
	v_agency_id uuid;
	v_inv uuid;
	v_inv2 uuid;
	v_inv_draft uuid;
	r_claimed boolean;
	r_paid boolean;
	r_count integer;
	r_names text[];
	r_ok boolean;
	v_n integer;
begin
	-- Fixtures ride on a real project/agency so FKs hold.
	select p.id, p.agency_id into v_project_id, v_agency_id
	  from public.projects p limit 1;
	if v_project_id is null then
		raise exception 'HARNESS SETUP: no projects row found — create a test workspace first.';
	end if;
	raise notice 'fixtures on project %, agency %', v_project_id, v_agency_id;

	-- Invoice 1: payable (sent), 100.00, acct_1, two locked vault files.
	insert into public.invoices
		(project_id, agency_id, amount_cents, status, take_rate_bps,
		 stripe_connected_account_id)
	values
		(v_project_id, v_agency_id, 10000, 'sent', 300, 'acct_1')
	returning id into v_inv;
	insert into public.project_files
		(project_id, file_name, file_size, file_path, uploaded_by,
		 content_type, preview_kind, is_vault, released_at)
	values
		(v_project_id, 'harness-a.pdf', 1234, 'harness/harness-a.pdf', v_agency_id,
		 'application/pdf', 'manifest', true, null),
		(v_project_id, 'harness-b.png', 5678, 'harness/harness-b.png', v_agency_id,
		 'image/png', 'manifest', true, null);

	-- ============ T1: happy path ============
	select claimed, already_paid, released_count, file_names
	  into r_claimed, r_paid, r_count, r_names
	  from public.apply_invoice_payment(
		'evt_harness_1', 'checkout.session.completed',
		v_inv, v_project_id, 'acct_1', 10000, 'pi_harness_1', 300);
	if not r_claimed then raise exception 'T1: expected claimed=true'; end if;
	if r_paid then raise exception 'T1: expected already_paid=false'; end if;
	if r_count <> 2 then raise exception 'T1: expected 2 files released, got %', r_count; end if;
	if array_length(r_names, 1) <> 2 then raise exception 'T1: expected 2 file names'; end if;

	-- Verify the invoice row, released files, and activity trail directly.
	if (select status from public.invoices where id = v_inv) <> 'paid'
		then raise exception 'T1: invoice not marked paid'; end if;
	if (select count(*) from public.project_files
	     where project_id = v_project_id and is_vault
	       and file_name in ('harness-a.pdf','harness-b.png')
	       and released_at is null) <> 0
		then raise exception 'T1: locked files were not released'; end if;
	-- Exact trail rows from this run (descriptions are distinctive).
	if (select count(*) from public.project_activities
	     where project_id = v_project_id
	       and action_type = 'invoice_paid'
	       and description = 'Invoice paid — releasing locked files.') <> 1
		then raise exception 'T1: missing invoice_paid activity'; end if;
	if (select count(*) from public.project_activities
	     where project_id = v_project_id
	       and action_type = 'vault_release'
	       and description = 'Invoice paid — released 2 locked files automatically') <> 1
		then raise exception 'T1: missing vault_release activity'; end if;
	raise notice 'T1 happy path: PASS';

	-- ============ T2: duplicate delivery, same event ============
	select claimed, already_paid, released_count
	  into r_claimed, r_paid, r_count
	  from public.apply_invoice_payment(
		'evt_harness_1', 'checkout.session.completed',
		v_inv, v_project_id, 'acct_1', 10000, 'pi_harness_1', 300);
	if r_claimed then raise exception 'T2: duplicate must return claimed=false'; end if;
	if r_paid then raise exception 'T2: duplicate must return already_paid=false'; end if;
	if r_count <> 0 then raise exception 'T2: duplicate must release 0 files'; end if;
	raise notice 'T2 duplicate delivery: PASS';

	-- ============ T3: second event vs paid invoice ============
	select claimed, already_paid, released_count
	  into r_claimed, r_paid, r_count
	  from public.apply_invoice_payment(
		'evt_harness_2', 'checkout.session.completed',
		v_inv, v_project_id, 'acct_1', 10000, 'pi_harness_2', 300);
	if not r_claimed then raise exception 'T3: second event must be claimed'; end if;
	if not r_paid then raise exception 'T3: expected already_paid=true'; end if;
	if (select count(*) from public.processed_stripe_events
	     where event_id = 'evt_harness_2') <> 1
		then raise exception 'T3: second event id was not permanently claimed'; end if;
	raise notice 'T3 second event vs paid invoice: PASS';

	-- Invoice 2: fresh payable invoice for the failure cases.
	insert into public.invoices
		(project_id, agency_id, amount_cents, status, take_rate_bps,
		 stripe_connected_account_id)
	values
		(v_project_id, v_agency_id, 5000, 'sent', 300, 'acct_1')
	returning id into v_inv2;

	-- ============ T4: amount mismatch -> raise + claim rolled back ============
	begin
		perform public.apply_invoice_payment(
			'evt_harness_3', 'checkout.session.completed',
			v_inv2, v_project_id, 'acct_1', 4999, 'pi_harness_3', 300);
		raise exception 'HARNESS_SENTINEL_T4';
	exception when others then
		if sqlerrm = 'HARNESS_SENTINEL_T4' then
			raise exception 'T4: amount mismatch did not raise';
		elsif sqlerrm not like '%amount mismatch%' then
			raise exception 'T4: wrong error: %', sqlerrm;
		end if;
	end;
	if (select count(*) from public.processed_stripe_events
	     where event_id = 'evt_harness_3') <> 0
		then raise exception 'T4: claim was NOT rolled back — poison retry bug'; end if;
	if (select status from public.invoices where id = v_inv2) <> 'sent'
		then raise exception 'T4: invoice status moved on failed payment'; end if;
	raise notice 'T4 amount mismatch rolls back claim: PASS';

	-- ============ T5: account mismatch -> raise + claim rolled back ============
	begin
		perform public.apply_invoice_payment(
			'evt_harness_4', 'checkout.session.completed',
			v_inv2, v_project_id, 'acct_EVIL', 5000, 'pi_harness_4', 300);
		raise exception 'HARNESS_SENTINEL_T5';
	exception when others then
		if sqlerrm = 'HARNESS_SENTINEL_T5' then
			raise exception 'T5: account mismatch did not raise';
		elsif sqlerrm not like '%connected account mismatch%' then
			raise exception 'T5: wrong error: %', sqlerrm;
		end if;
	end;
	if (select count(*) from public.processed_stripe_events
	     where event_id = 'evt_harness_4') <> 0
		then raise exception 'T5: claim was NOT rolled back'; end if;
	raise notice 'T5 account mismatch rolls back claim: PASS';

	-- ============ T6: draft invoice cannot transition ============
	insert into public.invoices
		(project_id, agency_id, amount_cents, status, take_rate_bps,
		 stripe_connected_account_id)
	values
		(v_project_id, v_agency_id, 5000, 'draft', 300, 'acct_1')
	returning id into v_inv_draft;
	begin
		perform public.apply_invoice_payment(
			'evt_harness_5', 'checkout.session.completed',
			v_inv_draft, v_project_id, 'acct_1', 5000, 'pi_harness_5', 300);
		raise exception 'HARNESS_SENTINEL_T6';
	exception when others then
		if sqlerrm = 'HARNESS_SENTINEL_T6' then
			raise exception 'T6: draft transition did not raise';
		elsif sqlerrm not like '%cannot transition%' then
			raise exception 'T6: wrong error: %', sqlerrm;
		end if;
	end;
	if (select count(*) from public.processed_stripe_events
	     where event_id = 'evt_harness_5') <> 0
		then raise exception 'T6: claim was NOT rolled back'; end if;
	raise notice 'T6 draft->paid rejected: PASS';

	-- ============ T7: unknown invoice ============
	begin
		perform public.apply_invoice_payment(
			'evt_harness_6', 'checkout.session.completed',
			gen_random_uuid(), v_project_id, 'acct_1', 5000, 'pi_harness_6', 300);
		raise exception 'HARNESS_SENTINEL_T7';
	exception when others then
		if sqlerrm = 'HARNESS_SENTINEL_T7' then
			raise exception 'T7: unknown invoice did not raise';
		elsif sqlerrm not like '%not found%' then
			raise exception 'T7: wrong error: %', sqlerrm;
		end if;
	end;
	if (select count(*) from public.processed_stripe_events
	     where event_id = 'evt_harness_6') <> 0
		then raise exception 'T7: claim was NOT rolled back'; end if;
	raise notice 'T7 unknown invoice: PASS';

	-- ============ T8: payment_failed logging ============
	select public.record_invoice_payment_failed(
		'evt_harness_7', 'payment_intent.payment_failed',
		v_project_id, v_inv2::text) into r_ok;
	if not r_ok then raise exception 'T8: expected true on first log'; end if;
	select public.record_invoice_payment_failed(
		'evt_harness_7', 'payment_intent.payment_failed',
		v_project_id, v_inv2::text) into r_ok;
	if r_ok then raise exception 'T8: duplicate failure event must be a no-op'; end if;
	select count(*) into v_n from public.project_activities
	 where project_id = v_project_id
	   and action_type = 'invoice_payment_failed'
	   and description like
	       'A payment attempt failed for invoice ' || left(v_inv2::text, 8) || '%';
	if v_n < 1 then raise exception 'T8: missing invoice_payment_failed activity'; end if;
	raise notice 'T8 payment_failed logging: PASS';

	raise notice 'ALL 007 HARNESS TESTS PASSED';
end $$;

rollback;
-- END. Everything above was rolled back. Nothing persisted.
