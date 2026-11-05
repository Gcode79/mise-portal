-- S4 (Rev. 2): an invoice with NO stored payment-intent ID
-- (predates PI recording) can never be matched: its refund is
-- claimed, recorded as refund_unmatched_legacy, and transitions
-- nothing — a human reconciles it.
delete from public.processed_stripe_events;
delete from public.project_activities;
delete from public.project_files;
delete from public.invoices;
delete from public.projects;
insert into public.projects values ('10000000-0000-0000-0000-000000000001');
insert into public.invoices (id, project_id, status, amount_cents, stripe_payment_intent_id)
values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'paid', 50000, null);

do $$
declare
	r record;
	v_status text;
begin
	select * into r from public.apply_invoice_refund(
		'evt_legacy_refund', 'charge.refunded',
		'20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
		50000, 50000, 'pi_B');
	if not r.claimed then raise exception 'S4: event must be claimed'; end if;
	if r.transitioned then raise exception 'S4: legacy refund must NOT transition'; end if;
	if r.notice is distinct from 'unmatched_legacy' then
		raise exception 'S4: expected notice=unmatched_legacy, got %', r.notice;
	end if;
	select status into v_status from public.invoices where id = '20000000-0000-0000-0000-000000000001';
	if v_status <> 'paid' then raise exception 'S4: invoice must stay paid, is %', v_status; end if;
	if not exists (select 1 from public.project_activities where action_type = 'refund_unmatched_legacy') then
		raise exception 'S4: refund_unmatched_legacy activity missing';
	end if;
end $$;
