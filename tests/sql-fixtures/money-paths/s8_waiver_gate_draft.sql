-- S8 (carry-in): the fee waiver applies only to invoices still
-- open for payment (sent/overdue) when the function holds the
-- lock. A DRAFT invoice with a fee-race-shaped amount must NOT be
-- waived or paid — the call raises 'cannot transition'. The
-- runner expects this file to FAIL with that message.
delete from public.processed_stripe_events;
delete from public.project_activities;
delete from public.project_files;
delete from public.invoices;
delete from public.projects;
insert into public.projects values ('10000000-0000-0000-0000-000000000001');
insert into public.invoices (id, project_id, status, amount_cents, late_fee_cents)
values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'draft', 52500, 2500);

select * from public.apply_invoice_payment(
	'evt_draft_pay', 'checkout.session.completed',
	'20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
	null, 50000, 'pi_A', 0);
