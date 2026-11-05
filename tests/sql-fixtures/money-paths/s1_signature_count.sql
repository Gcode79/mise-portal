-- S1 (Rev. 1): after migration 065, exactly ONE signature exists
-- per function, the refund/dispute signatures carry the new
-- payment-intent parameter, and EXECUTE is service_role-only
-- (revoked from public, anon, authenticated).
do $$
declare
	v_refund int;
	v_dispute int;
	v_args int;
begin
	select count(*) into v_refund
	  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
	 where n.nspname = 'public' and p.proname = 'apply_invoice_refund';
	if v_refund <> 1 then
		raise exception 'S1: expected exactly 1 apply_invoice_refund signature, found %', v_refund;
	end if;
	select count(*) into v_dispute
	  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
	 where n.nspname = 'public' and p.proname = 'apply_invoice_dispute';
	if v_dispute <> 1 then
		raise exception 'S1: expected exactly 1 apply_invoice_dispute signature, found %', v_dispute;
	end if;
	select p.pronargs into v_args
	  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
	 where n.nspname = 'public' and p.proname = 'apply_invoice_refund';
	if v_args <> 7 then
		raise exception 'S1: apply_invoice_refund must take 7 arguments (incl. payment intent), found %', v_args;
	end if;
	if has_function_privilege('anon', 'public.apply_invoice_refund(text,text,uuid,uuid,integer,integer,text)', 'execute') then
		raise exception 'S1: anon must NOT execute apply_invoice_refund';
	end if;
	if has_function_privilege('authenticated', 'public.apply_invoice_refund(text,text,uuid,uuid,integer,integer,text)', 'execute') then
		raise exception 'S1: authenticated must NOT execute apply_invoice_refund';
	end if;
	if not has_function_privilege('service_role', 'public.apply_invoice_refund(text,text,uuid,uuid,integer,integer,text)', 'execute') then
		raise exception 'S1: service_role MUST execute apply_invoice_refund';
	end if;
	if has_function_privilege('anon', 'public.apply_invoice_dispute(text,text,uuid,uuid,text,text)', 'execute') then
		raise exception 'S1: anon must NOT execute apply_invoice_dispute';
	end if;
	if not has_function_privilege('service_role', 'public.apply_invoice_dispute(text,text,uuid,uuid,text,text)', 'execute') then
		raise exception 'S1: service_role MUST execute apply_invoice_dispute';
	end if;
end $$;
