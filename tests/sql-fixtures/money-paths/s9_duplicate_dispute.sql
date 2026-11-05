-- S9 (W2): a LOST dispute on a DUPLICATE charge must not flip the
-- genuinely paid invoice: claimed, no transition, invoice stays
-- paid, dispute_on_nonpaying_charge recorded. Control: a created
-- dispute from the PAYING charge still marks it disputed.
delete from public.processed_stripe_events;
delete from public.project_activities;
delete from public.project_files;
delete from public.invoices;
delete from public.projects;
insert into public.projects values ('10000000-0000-0000-0000-000000000001');
insert into public.invoices (id, project_id, status, amount_cents, stripe_payment_intent_id)
values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'paid', 50000, 'pi_A');
insert into public.project_files (id, project_id, is_vault, released_at, released_by_invoice_id, file_name)
values ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', true, now(), '20000000-0000-0000-0000-000000000001', 'a.pdf');

do $$
declare
	r record;
	v_status text;
	v_released timestamptz;
begin
	select * into r from public.apply_invoice_dispute(
		'evt_dup_dispute', 'charge.dispute.closed',
		'20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
		'lost', 'pi_B');
	if not r.claimed then raise exception 'S9: event must be claimed'; end if;
	if r.transitioned then raise exception 'S9: duplicate-charge dispute must NOT transition'; end if;
	if r.notice is distinct from 'nonpaying_charge' then
		raise exception 'S9: expected notice=nonpaying_charge, got %', r.notice;
	end if;
	select status into v_status from public.invoices where id = '20000000-0000-0000-0000-000000000001';
	if v_status <> 'paid' then raise exception 'S9: invoice must stay paid, is %', v_status; end if;
	select released_at into v_released from public.project_files where id = '30000000-0000-0000-0000-000000000001';
	if v_released is null then raise exception 'S9: the file must stay released'; end if;
	if not exists (select 1 from public.project_activities where action_type = 'dispute_on_nonpaying_charge') then
		raise exception 'S9: dispute_on_nonpaying_charge activity missing';
	end if;

	-- Control: the paying charge's dispute still works.
	select * into r from public.apply_invoice_dispute(
		'evt_good_dispute', 'charge.dispute.created',
		'20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
		'created', 'pi_A');
	if not r.transitioned then raise exception 'S9 control: paying charge dispute must transition to disputed'; end if;
	select status into v_status from public.invoices where id = '20000000-0000-0000-0000-000000000001';
	if v_status <> 'disputed' then raise exception 'S9 control: invoice must be disputed, is %', v_status; end if;
end $$;
