-- S3 (W2 control): a full refund on the charge that DID pay the
-- invoice still transitions it and re-locks exactly its files.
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
	select * into r from public.apply_invoice_refund(
		'evt_good_refund', 'charge.refunded',
		'20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
		50000, 50000, 'pi_A');
	if not r.claimed or not r.transitioned then
		raise exception 'S3: the paying charge\u2019s refund must transition (claimed %, transitioned %)', r.claimed, r.transitioned;
	end if;
	select status into v_status from public.invoices where id = '20000000-0000-0000-0000-000000000001';
	if v_status <> 'refunded' then raise exception 'S3: invoice must be refunded, is %', v_status; end if;
	select released_at into v_released from public.project_files where id = '30000000-0000-0000-0000-000000000001';
	if v_released is not null then raise exception 'S3: the file must be re-locked'; end if;
end $$;
