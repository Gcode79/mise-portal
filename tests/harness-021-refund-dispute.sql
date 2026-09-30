-- 021 TEST HARNESS — apply_invoice_refund / apply_invoice_dispute (+ v021 payment stamp)
--
-- READ THIS BEFORE RUNNING:
--   1. Run against a SCRATCH database (local PostgreSQL), NOT production.
--      It builds a minimal schema, applies migrations/021, runs the tests,
--      and rolls everything back.
--   2. Run as a superuser (needs CREATE EXTENSION pgcrypto), from the repo
--      root so the relative \\i path below resolves:
--        psql -v ON_ERROR_STOP=1 -f tests/harness-021-refund-dispute.sql
--   3. The script wraps EVERYTHING in one transaction and ends with
--      ROLLBACK. No fixture or test data persists. Do NOT change the final
--      ROLLBACK to COMMIT.
--   4. VERIFIED 2026-09-30: ALL 021 TESTS PASSED on PostgreSQL 16
--      (scratch DB, rolled back).
--
begin;

create extension if not exists pgcrypto;
-- The migration grants EXECUTE to service_role (Supabase convention).
DO $$ BEGIN
	IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
		CREATE ROLE service_role NOLOGIN;
	END IF;
END $$;

-- Minimal schema: only what the 021 functions touch (faithful to the real
-- column definitions in 005/006/014/018).
-- Scratch schema for migration 021 testing. Minimal but faithful to the
-- real column definitions in 005/006/014/018 (only columns the RPCs touch).
create extension if not exists pgcrypto;
-- (service_role is created by the idempotent block above)

create table public.users (
	id uuid primary key default gen_random_uuid(),
	email text
);
create table public.projects (
	id uuid primary key default gen_random_uuid(),
	agency_id uuid references public.users(id),
	is_archived boolean
);
create table public.project_milestones (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects(id) on delete cascade,
	title text,
	paid_at timestamptz
);
create table public.project_files (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects(id) on delete cascade,
	file_name text,
	is_vault boolean not null default false,
	released_at timestamptz,
	released_by uuid,
	milestone_id uuid references public.project_milestones(id),
	deleted_at timestamptz
);
create table public.invoices (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects(id) on delete cascade,
	agency_id uuid not null references public.users(id) on delete cascade,
	amount_cents integer not null check (amount_cents > 0),
	currency text not null default 'usd',
	status text not null default 'draft'
		check (status in ('draft', 'sent', 'paid', 'overdue', 'void')),
	take_rate_bps integer not null,
	stripe_checkout_session_id text,
	stripe_payment_intent_id text,
	stripe_connected_account_id text,
	application_fee_cents integer,
	due_at timestamptz,
	sent_at timestamptz,
	paid_at timestamptz,
	last_reminder_at timestamptz,
	reminder_count integer not null default 0,
	created_at timestamptz not null default now(),
	milestone_id uuid references public.project_milestones(id)
);
create table public.processed_stripe_events (
	event_id text primary key,
	type text not null,
	created_at timestamptz not null default now()
);
create table public.project_activities (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null references public.projects(id) on delete cascade,
	action_type text,
	description text,
	created_at timestamptz not null default now()
);

-- Apply the migration under test.
\i migrations/021_refund_dispute_states.sql


do $$
declare
	v_agency uuid;
	v_project uuid;
	v_ms uuid;
	v_inv_a uuid; -- general invoice
	v_inv_b uuid; -- milestone invoice
	v_inv_c uuid; -- second general invoice (precision check)
	v_file_a1 uuid; -- released by invoice A
	v_file_a2 uuid; -- released by invoice A
	v_file_b1 uuid; -- released by invoice B
	v_file_legacy uuid; -- released pre-021 (NULL stamp)
	v_r record;
	v_n integer;
begin
	-- Fixtures ---------------------------------------------------------
	insert into public.users (email) values ('studio@example.com') returning id into v_agency;
	insert into public.projects (agency_id) values (v_agency) returning id into v_project;
	insert into public.project_milestones (project_id, title) values (v_project, 'Milestone 1') returning id into v_ms;

	insert into public.invoices (project_id, agency_id, amount_cents, status, take_rate_bps)
	values (v_project, v_agency, 10000, 'sent', 300) returning id into v_inv_a;
	insert into public.invoices (project_id, agency_id, amount_cents, status, take_rate_bps, milestone_id)
	values (v_project, v_agency, 20000, 'sent', 300, v_ms) returning id into v_inv_b;
	insert into public.invoices (project_id, agency_id, amount_cents, status, take_rate_bps)
	values (v_project, v_agency, 5000, 'sent', 300) returning id into v_inv_c;

	insert into public.project_files (project_id, file_name, is_vault)
	values (v_project, 'a1.png', true) returning id into v_file_a1;
	insert into public.project_files (project_id, file_name, is_vault)
	values (v_project, 'a2.png', true) returning id into v_file_a2;
	insert into public.project_files (project_id, file_name, is_vault, milestone_id)
	values (v_project, 'b1.png', true, v_ms) returning id into v_file_b1;
	-- Pre-021 release: released_at set but NO invoice stamp (as 014/019 did).
	insert into public.project_files (project_id, file_name, is_vault, released_at)
	values (v_project, 'legacy.png', true, now()) returning id into v_file_legacy;

	-- Pay A (releases a1, a2) and B (releases b1) through the v021 RPC.
	select * into v_r from public.apply_invoice_payment('evt-pay-a', 'checkout.session.completed', v_inv_a, v_project, null, 10000, 'pi_a', 300);
	if not (v_r.claimed and not v_r.already_paid and v_r.released_count = 2) then
		raise exception 'setup: paying A failed: %', row_to_json(v_r);
	end if;
	select * into v_r from public.apply_invoice_payment('evt-pay-b', 'checkout.session.completed', v_inv_b, v_project, null, 20000, 'pi_b', 600);
	if not (v_r.claimed and not v_r.already_paid and v_r.released_count = 1) then
		raise exception 'setup: paying B failed: %', row_to_json(v_r);
	end if;

	-- T11: v021 stamps released_by_invoice_id on the files it releases.
	select count(*) into v_n from public.project_files
	 where id in (v_file_a1, v_file_a2) and released_by_invoice_id = v_inv_a;
	if v_n <> 2 then raise exception 'T11 failed: invoice A stamp missing on % rows', 2 - v_n; end if;
	select released_by_invoice_id into v_r from public.project_files where id = v_file_b1;
	if v_r.released_by_invoice_id <> v_inv_b then raise exception 'T11 failed: invoice B stamp wrong'; end if;
	raise notice 'T11 ok: payment stamps released_by_invoice_id';

	-- T1: full refund of A -> refunded, ONLY A's files re-locked ----------
	select * into v_r from public.apply_invoice_refund('evt-ref-a', 'charge.refunded', v_inv_a, v_project, 10000, 10000);
	if not (v_r.claimed and v_r.transitioned and v_r.relocked_count = 2) then
		raise exception 'T1 failed: %', row_to_json(v_r);
	end if;
	select status into v_r from public.invoices where id = v_inv_a;
	if v_r.status <> 'refunded' then raise exception 'T1 failed: status is %', v_r.status; end if;
	-- A's files re-locked...
	select count(*) into v_n from public.project_files
	 where id in (v_file_a1, v_file_a2) and released_at is null and released_by_invoice_id is null;
	if v_n <> 2 then raise exception 'T1 failed: A files not re-locked'; end if;
	-- ...B's file untouched (precision: no cross-invoice re-lock)...
	select count(*) into v_n from public.project_files
	 where id = v_file_b1 and released_at is not null and released_by_invoice_id = v_inv_b;
	if v_n <> 1 then raise exception 'T1 failed: B file was re-locked by A refund'; end if;
	-- ...legacy file untouched.
	select count(*) into v_n from public.project_files
	 where id = v_file_legacy and released_at is not null;
	if v_n <> 1 then raise exception 'T1 failed: legacy file touched'; end if;
	-- Activity trail mentions the re-lock.
	select count(*) into v_n from public.project_activities
	 where project_id = v_project and action_type = 'vault_relock';
	if v_n <> 1 then raise exception 'T1 failed: vault_relock activity missing'; end if;
	raise notice 'T1 ok: full refund -> refunded + precise re-lock';

	-- T3: duplicate refund event -> no-op --------------------------------
	select * into v_r from public.apply_invoice_refund('evt-ref-a', 'charge.refunded', v_inv_a, v_project, 10000, 10000);
	if v_r.claimed or v_r.transitioned or v_r.relocked_count <> 0 then
		raise exception 'T3 failed: duplicate was not a no-op: %', row_to_json(v_r);
	end if;
	raise notice 'T3 ok: duplicate refund event is a no-op';

	-- T9: refunded invoice cannot be re-paid ----------------------------
	begin
		perform public.apply_invoice_payment('evt-repay-a', 'checkout.session.completed', v_inv_a, v_project, null, 10000, 'pi_a2', 300);
		raise exception 'T9 failed: re-paying a refunded invoice did not raise';
	exception when others then
		if sqlerrm not like '%cannot transition from refunded to paid%' then
			raise exception 'T9 failed: wrong error: %', sqlerrm;
		end if;
	end;
	-- The failed payment's claim must have rolled back (retry-safe).
	select count(*) into v_n from public.processed_stripe_events where event_id = 'evt-repay-a';
	if v_n <> 0 then raise exception 'T9 failed: claim survived the raise'; end if;
	raise notice 'T9 ok: refunded invoice cannot transition back to paid';

	-- T2: partial refund of B -> stays paid, no re-lock ------------------
	select * into v_r from public.apply_invoice_refund('evt-ref-b-partial', 'charge.refunded', v_inv_b, v_project, 5000, 20000);
	if not v_r.claimed or v_r.transitioned or v_r.relocked_count <> 0 then
		raise exception 'T2 failed: %', row_to_json(v_r);
	end if;
	select status into v_r from public.invoices where id = v_inv_b;
	if v_r.status <> 'paid' then raise exception 'T2 failed: partial refund changed status to %', v_r.status; end if;
	select count(*) into v_n from public.project_files
	 where id = v_file_b1 and released_at is not null;
	if v_n <> 1 then raise exception 'T2 failed: partial refund re-locked files'; end if;
	select count(*) into v_n from public.project_activities
	 where project_id = v_project and action_type = 'refund_partial';
	if v_n <> 1 then raise exception 'T2 failed: refund_partial activity missing'; end if;
	raise notice 'T2 ok: partial refund keeps paid, no re-lock, paper trail';

	-- T5: dispute created on B -> disputed, files stay released ----------
	select * into v_r from public.apply_invoice_dispute('evt-disp-b', 'charge.dispute.created', v_inv_b, v_project, 'created');
	if not (v_r.claimed and v_r.transitioned and v_r.relocked_count = 0 and v_r.new_status = 'disputed') then
		raise exception 'T5 failed: %', row_to_json(v_r);
	end if;
	select status into v_r from public.invoices where id = v_inv_b;
	if v_r.status <> 'disputed' then raise exception 'T5 failed: status is %', v_r.status; end if;
	select count(*) into v_n from public.project_files
	 where id = v_file_b1 and released_at is not null;
	if v_n <> 1 then raise exception 'T5 failed: dispute created re-locked files'; end if;
	raise notice 'T5 ok: dispute created -> disputed, no re-lock';

	-- T6: dispute won on B -> back to paid -------------------------------
	select * into v_r from public.apply_invoice_dispute('evt-disp-b-won', 'charge.dispute.closed', v_inv_b, v_project, 'won');
	if not (v_r.claimed and v_r.transitioned and v_r.new_status = 'paid') then
		raise exception 'T6 failed: %', row_to_json(v_r);
	end if;
	select status into v_r from public.invoices where id = v_inv_b;
	if v_r.status <> 'paid' then raise exception 'T6 failed: status is %', v_r.status; end if;
	raise notice 'T6 ok: dispute won -> paid';

	-- T7: dispute lost on C (pay C first, then dispute created + lost) ----
	select * into v_r from public.apply_invoice_payment('evt-pay-c', 'checkout.session.completed', v_inv_c, v_project, null, 5000, 'pi_c', 150);
	if not v_r.claimed or v_r.already_paid then raise exception 'setup: paying C failed'; end if;
	perform public.apply_invoice_dispute('evt-disp-c', 'charge.dispute.created', v_inv_c, v_project, 'created');
	select * into v_r from public.apply_invoice_dispute('evt-disp-c-lost', 'charge.dispute.closed', v_inv_c, v_project, 'lost');
	if not (v_r.claimed and v_r.transitioned and v_r.new_status = 'refunded') then
		raise exception 'T7 failed: %', row_to_json(v_r);
	end if;
	select status into v_r from public.invoices where id = v_inv_c;
	if v_r.status <> 'refunded' then raise exception 'T7 failed: status is %', v_r.status; end if;
	-- C released a1/a2 again? No — A's refund re-locked a1/a2; C is a general
	-- invoice, so paying C re-released the unassigned locked files (a1, a2).
	-- The lost dispute must re-lock exactly those (stamped to C now).
	select count(*) into v_n from public.project_files
	 where released_by_invoice_id = v_inv_c;
	if v_n <> 0 then raise exception 'T7 failed: % files still stamped to C', v_n; end if;
	select count(*) into v_n from public.project_files
	 where id in (v_file_a1, v_file_a2) and released_at is null;
	if v_n <> 2 then raise exception 'T7 failed: C files not re-locked after lost dispute'; end if;
	raise notice 'T7 ok: dispute lost -> refunded + precise re-lock';

	-- T4: refund on an UNPAID invoice raises ------------------------------
	insert into public.invoices (project_id, agency_id, amount_cents, status, take_rate_bps)
	values (v_project, v_agency, 7000, 'sent', 300) returning id into v_inv_a;
	begin
		perform public.apply_invoice_refund('evt-ref-unpaid2', 'charge.refunded', v_inv_a, v_project, 7000, 7000);
		raise exception 'T4 failed: refund on sent invoice did not raise';
	exception when others then
		if sqlerrm not like '%cannot transition from sent to refunded%' then
			raise exception 'T4 failed: wrong error: %', sqlerrm;
		end if;
	end;
	select count(*) into v_n from public.processed_stripe_events where event_id = 'evt-ref-unpaid2';
	if v_n <> 0 then raise exception 'T4 failed: claim survived the raise'; end if;
	raise notice 'T4 ok: refund on unpaid invoice raises, claim rolls back';

	-- T8: dispute created on a void invoice raises ------------------------
	update public.invoices set status = 'void' where id = v_inv_a;
	begin
		perform public.apply_invoice_dispute('evt-disp-void', 'charge.dispute.created', v_inv_a, v_project, 'created');
		raise exception 'T8 failed: dispute on void invoice did not raise';
	exception when others then
		if sqlerrm not like '%cannot transition from void to disputed%' then
			raise exception 'T8 failed: wrong error: %', sqlerrm;
		end if;
	end;
	raise notice 'T8 ok: dispute on void invoice raises';

	-- T10: pre-021 files (NULL stamp) survive a refund untouched -----------
	-- v_file_legacy still released from the fixture; refund B fully would
	-- only re-lock b1. Use a fresh invoice to be explicit.
	insert into public.invoices (project_id, agency_id, amount_cents, status, take_rate_bps)
	values (v_project, v_agency, 3000, 'sent', 300) returning id into v_inv_a;
	-- b1 is released by B with a stamp; legacy has none. Refund B fully:
	select * into v_r from public.apply_invoice_refund('evt-ref-b-full', 'charge.refunded', v_inv_b, v_project, 20000, 20000);
	if not (v_r.claimed and v_r.transitioned and v_r.relocked_count = 1) then
		raise exception 'T10 failed: %', row_to_json(v_r);
	end if;
	select count(*) into v_n from public.project_files
	 where id = v_file_legacy and released_at is not null;
	if v_n <> 1 then raise exception 'T10 failed: pre-021 file was re-locked'; end if;
	raise notice 'T10 ok: pre-021 files (NULL stamp) untouched by refund re-lock';

	raise notice 'ALL 021 TESTS PASSED';
end;
$$;

rollback;
