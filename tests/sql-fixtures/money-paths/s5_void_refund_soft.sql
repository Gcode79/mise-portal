-- S5 (W3 + carry-in): a refund against a VOID invoice takes the
-- soft path — claimed, activity recorded, owner-notice raised via
-- the notice column, NO exception (today this raises and Stripe
-- retries until the event is lost).
delete from public.processed_stripe_events;
delete from public.project_activities;
delete from public.project_files;
delete from public.invoices;
delete from public.projects;
insert into public.projects values ('10000000-0000-0000-0000-000000000001');
insert into public.invoices (id, project_id, status, amount_cents, stripe_payment_intent_id)
values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'void', 50000, 'pi_A');

do $$
declare
	r record;
begin
	select * into r from public.apply_invoice_refund(
		'evt_void_refund', 'charge.refunded',
		'20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
		50000, 50000, 'pi_A');
	if not r.claimed then raise exception 'S5: event must be claimed'; end if;
	if r.transitioned then raise exception 'S5: void refund must NOT transition'; end if;
	if r.notice is distinct from 'soft_state' then
		raise exception 'S5: expected notice=soft_state, got %', r.notice;
	end if;
	if not exists (select 1 from public.project_activities where action_type = 'refund_unprocessed') then
		raise exception 'S5: refund_unprocessed activity missing';
	end if;
end $$;
