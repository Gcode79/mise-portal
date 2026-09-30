-- 019 TEST HARNESS — apply_invoice_payment / reconcile_paid_unreleased trash exclusion
--
-- READ THIS BEFORE RUNNING:
--   1. Run against a SCRATCH database (local PostgreSQL), NOT production.
--      It builds a minimal schema, applies migrations/019, runs the tests,
--      and rolls everything back.
--   2. Run as a superuser (needs CREATE EXTENSION pgcrypto).
--   3. The script wraps EVERYTHING in one transaction and ends with
--      ROLLBACK. No fixture or test data persists. Do NOT change the final
--      ROLLBACK to COMMIT.
--
-- What it proves:
--   T1  general invoice: a trashed locked file is NOT released on payment;
--       the live locked file IS; released_count and file_names exclude trash
--   T2  milestone invoice: trashed milestone file NOT released, live one IS,
--       milestone still stamped paid
--   T3  reconcile dry-run: a paid milestone invoice whose only unreleased
--       files are trashed reports stuck_files = 0 (not stuck)
--   T4  reconcile fix: releases the live stuck file, leaves the trashed one
--
-- Any failed assertion raises EXCEPTION, which rolls the whole script back.
-- Success ends with "ALL 019 HARNESS TESTS PASSED" in the notices.

begin;

create extension if not exists pgcrypto;
-- The migration grants EXECUTE to service_role (Supabase convention).
create role service_role nologin;

-- Minimal schema: only what the 019 functions touch.
create table projects (id uuid primary key, agency_id uuid);
create table project_milestones (id uuid primary key, project_id uuid not null, title text, paid_at timestamptz);
create table invoices (
	id uuid primary key, project_id uuid not null, agency_id uuid,
	amount_cents integer, status text, take_rate_bps integer,
	stripe_connected_account_id text, milestone_id uuid,
	paid_at timestamptz, stripe_payment_intent_id text, application_fee_cents integer,
	stripe_checkout_session_id text
);
create table project_files (
	id uuid primary key, project_id uuid not null, file_name text,
	is_vault boolean, released_at timestamptz, released_by uuid,
	milestone_id uuid, deleted_at timestamptz
);
create table project_activities (
	id uuid primary key default gen_random_uuid(),
	project_id uuid, action_type text, description text, created_at timestamptz default now()
);
create table processed_stripe_events (event_id text primary key, type text);

-- Apply the migration under test (adjust path when running manually).
\i migrations/019_payment_release_skips_trash.sql

do $$
declare
	v_project uuid := gen_random_uuid();
	v_agency uuid := gen_random_uuid();
	v_ms uuid := gen_random_uuid();
	v_ms2 uuid := gen_random_uuid();
	v_inv uuid := gen_random_uuid();
	v_inv_ms uuid := gen_random_uuid();
	v_inv_stuck uuid := gen_random_uuid();
	v_live uuid := gen_random_uuid();
	v_trashed uuid := gen_random_uuid();
	v_live_ms uuid := gen_random_uuid();
	v_trashed_ms uuid := gen_random_uuid();
	v_live_stuck uuid := gen_random_uuid();
	v_trashed_stuck uuid := gen_random_uuid();
	r_claimed boolean; r_paid boolean; r_count integer; r_names text[];
	v_released timestamptz;
	v_n integer;
begin
	insert into projects (id, agency_id) values (v_project, v_agency);
	insert into project_milestones (id, project_id, title) values
		(v_ms, v_project, 'M1'), (v_ms2, v_project, 'M2');

	-- T1 fixtures: general invoice, one live + one trashed locked file.
	insert into invoices (id, project_id, agency_id, amount_cents, status, stripe_connected_account_id)
	values (v_inv, v_project, v_agency, 10000, 'sent', 'acct_1');
	insert into project_files (id, project_id, file_name, is_vault)
	values (v_live, v_project, 'live.png', true),
	       (v_trashed, v_project, 'trashed.png', true);
	update project_files set deleted_at = now() where id = v_trashed;

	select claimed, already_paid, released_count, file_names
	  into r_claimed, r_paid, r_count, r_names
	  from public.apply_invoice_payment('evt_t1', 'checkout.session.completed', v_inv, v_project, 'acct_1', 10000, 'pi_t1', 300);
	if not r_claimed then raise exception 'T1: event not claimed'; end if;
	if r_paid then raise exception 'T1: wrongly reported already_paid'; end if;
	if r_count <> 1 then raise exception 'T1: released_count % <> 1', r_count; end if;
	if r_names <> array['live.png'] then raise exception 'T1: file_names % wrong', r_names; end if;
	select released_at into v_released from project_files where id = v_live;
	if v_released is null then raise exception 'T1: live file was not released'; end if;
	select released_at into v_released from project_files where id = v_trashed;
	if v_released is not null then raise exception 'T1: TRASHED file was released'; end if;
	raise notice 'T1 ok: trashed file excluded from general-invoice release';

	-- T2 fixtures: milestone invoice, one live + one trashed milestone file.
	insert into invoices (id, project_id, agency_id, amount_cents, status, stripe_connected_account_id, milestone_id)
	values (v_inv_ms, v_project, v_agency, 5000, 'sent', 'acct_1', v_ms);
	insert into project_files (id, project_id, file_name, is_vault, milestone_id)
	values (v_live_ms, v_project, 'ms-live.png', true, v_ms),
	       (v_trashed_ms, v_project, 'ms-trashed.png', true, v_ms);
	update project_files set deleted_at = now() where id = v_trashed_ms;

	select claimed, already_paid, released_count, file_names
	  into r_claimed, r_paid, r_count, r_names
	  from public.apply_invoice_payment('evt_t2', 'checkout.session.completed', v_inv_ms, v_project, 'acct_1', 5000, 'pi_t2', 150);
	if r_count <> 1 then raise exception 'T2: released_count % <> 1', r_count; end if;
	if r_names <> array['ms-live.png'] then raise exception 'T2: file_names % wrong', r_names; end if;
	select released_at into v_released from project_files where id = v_trashed_ms;
	if v_released is not null then raise exception 'T2: TRASHED milestone file was released'; end if;
	select paid_at into v_released from project_milestones where id = v_ms;
	if v_released is null then raise exception 'T2: milestone not stamped paid'; end if;
	raise notice 'T2 ok: trashed file excluded from milestone-invoice release';

	-- T3: paid milestone invoice whose only unreleased files are trashed -> not stuck.
	insert into invoices (id, project_id, agency_id, amount_cents, status, stripe_connected_account_id, milestone_id, paid_at)
	values (v_inv_stuck, v_project, v_agency, 7000, 'paid', 'acct_1', v_ms2, now());
	insert into project_files (id, project_id, file_name, is_vault, milestone_id, deleted_at)
	values (v_trashed_stuck, v_project, 'stuck-trashed.png', true, v_ms2, now());

	select count(*) into v_n from public.reconcile_paid_unreleased(true) where stuck_files <> 0;
	if v_n <> 0 then raise exception 'T3: trashed-only invoice reported as stuck'; end if;
	raise notice 'T3 ok: reconcile dry-run ignores trashed files';

	-- T4: one live stuck file + one trashed stuck file; fix releases only the live one.
	insert into project_files (id, project_id, file_name, is_vault, milestone_id)
	values (v_live_stuck, v_project, 'stuck-live.png', true, v_ms2);
	perform public.reconcile_paid_unreleased(false);
	select released_at into v_released from project_files where id = v_live_stuck;
	if v_released is null then raise exception 'T4: live stuck file was not released'; end if;
	select released_at into v_released from project_files where id = v_trashed_stuck;
	if v_released is not null then raise exception 'T4: TRASHED stuck file was released'; end if;
	raise notice 'T4 ok: reconcile fix releases live files only';

	raise notice 'ALL 019 HARNESS TESTS PASSED';
end;
$$;

rollback;
