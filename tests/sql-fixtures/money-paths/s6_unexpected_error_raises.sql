-- S6 (Rev. 3): the soft path covers EXPECTED states only. An
-- unknown dispute outcome is a real error and must still RAISE,
-- so the handler 500s and Stripe retries. The runner expects
-- this file to FAIL with 'unknown dispute outcome'.
delete from public.processed_stripe_events;
delete from public.project_activities;
delete from public.project_files;
delete from public.invoices;
delete from public.projects;
insert into public.projects values ('10000000-0000-0000-0000-000000000001');
insert into public.invoices (id, project_id, status, amount_cents, stripe_payment_intent_id)
values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'paid', 50000, 'pi_A');

select * from public.apply_invoice_dispute(
	'evt_bogus', 'charge.dispute.closed',
	'20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
	'bogus', 'pi_A');
