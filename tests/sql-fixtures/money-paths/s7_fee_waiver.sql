-- S7 (W1): the fee-race payment applies ATOMICALLY inside
-- apply_invoice_payment: quoted 50000, the row carries 52500 with
-- a 2500 late fee, status overdue. After the call: invoice paid
-- at 50000, fee zeroed, late_fee_waived + invoice_paid activities
-- written, the locked file released and stamped.
delete from public.processed_stripe_events;
delete from public.project_activities;
delete from public.project_files;
delete from public.invoices;
delete from public.projects;
insert into public.projects values ('10000000-0000-0000-0000-000000000001');
insert into public.invoices (id, project_id, status, amount_cents, late_fee_cents)
values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'overdue', 52500, 2500);
insert into public.project_files (id, project_id, is_vault, released_at, file_name)
values ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', true, null, 'a.pdf');

do $$
declare
	r record;
	v_inv record;
	v_released timestamptz;
begin
	select * into r from public.apply_invoice_payment(
		'evt_fee_race', 'checkout.session.completed',
		'20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
		null, 50000, 'pi_A', 0);
	if not r.claimed then raise exception 'S7: payment must be claimed'; end if;
	select status, amount_cents, late_fee_cents into v_inv
	  from public.invoices where id = '20000000-0000-0000-0000-000000000001';
	if v_inv.status <> 'paid' then raise exception 'S7: invoice must be paid, is %', v_inv.status; end if;
	if v_inv.amount_cents <> 50000 then raise exception 'S7: amount must be the pre-fee 50000, is %', v_inv.amount_cents; end if;
	if v_inv.late_fee_cents <> 0 then raise exception 'S7: the fee must be waived to 0, is %', v_inv.late_fee_cents; end if;
	if not exists (select 1 from public.project_activities where action_type = 'late_fee_waived') then
		raise exception 'S7: late_fee_waived activity missing';
	end if;
	select released_at into v_released from public.project_files where id = '30000000-0000-0000-0000-000000000001';
	if v_released is null then raise exception 'S7: the file must be released'; end if;
end $$;
