-- 015_plan_cap_enforcement.sql
--
-- STATUS: PENDING — needs Joshua's explicit approval before applying via
-- the Supabase MCP (remote migration). List applied migrations first;
-- 014 must be applied before this (no dependency, but keep order).
--
-- Makes the advertised tier ladder real. Two caps the landing page already
-- promises but no code enforced:
--
--   Clients per studio:      Solo 5 / Studio 25 / White-Label unlimited
--   Storage per studio:      Solo 25 GB / Studio 100 GB / White-Label 500 GB
--
-- Semantics (decided 2026-09-29):
-- - A "client" is a distinct client_email across the studio's projects. A
--   second project for an existing client consumes no new slot.
-- - Storage is AGGREGATE across every project of the studio, not per
--   project. Released files and client uploads count — bytes are bytes.
-- - Both checks live in BEFORE INSERT triggers, SECURITY DEFINER, so every
--   insert path (dashboard, vault, admin, future routes) is covered and no
--   app code can bypass them.
-- - Concurrency: each trigger takes a FOR UPDATE row lock on the studio's
--   users row inside the inserting transaction, so two simultaneous
--   inserts cannot both slip under the cap. The lock is per-studio; other
--   studios are never blocked.
-- - Failures raise CLIENT_CAP_EXCEEDED / STORAGE_CAP_EXCEEDED. App code maps
--   these to friendly messages; upload routes already delete the orphaned
--   storage object when the row insert fails.
--
-- CREATE OR REPLACE / IF NOT EXISTS throughout: re-runs are safe.

-- ---------------------------------------------------------------------------
-- 1. Client cap: distinct client_email per studio.
-- ---------------------------------------------------------------------------
create or replace function public.check_client_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
	v_plan text;
	v_cap integer;
	v_count integer;
begin
	if new.client_email is null or btrim(new.client_email) = '' then
		return new;
	end if;
	if new.agency_id is null then
		return new;
	end if;

	-- Serialize concurrent project creates per studio.
	select u.plan into v_plan
	  from public.users u
	 where u.id = new.agency_id
	 for update;

	v_cap := case v_plan
		when 'solo' then 5
		when 'studio' then 25
		when 'whitelabel' then null
		else 5
	end;

	-- Unlimited plan: nothing to check.
	if v_cap is null then
		return new;
	end if;

	-- A project for an already-known client consumes no new slot. The row
	-- being written is excluded so updates don't count themselves.
	if exists (
		select 1
		  from public.projects p
		 where p.agency_id = new.agency_id
		   and lower(p.client_email) = lower(new.client_email)
		   and p.id is distinct from new.id
	) then
		return new;
	end if;

	select count(distinct lower(p.client_email)) into v_count
	  from public.projects p
	 where p.agency_id = new.agency_id
	   and p.client_email is not null
	   and btrim(p.client_email) <> '';

	if v_count >= v_cap then
		raise exception 'CLIENT_CAP_EXCEEDED: plan % allows % clients',
			coalesce(v_plan, 'unknown'), v_cap;
	end if;

	return new;
end;
$$;

comment on function public.check_client_cap() is
	'Enforces the per-plan client cap (Solo 5 / Studio 25 / White-Label unlimited) on project insert/update. A distinct client_email per studio; repeat projects for a known client consume no slot.';

drop trigger if exists trg_client_cap on public.projects;
create trigger trg_client_cap
	before insert or update of client_email, agency_id on public.projects
	for each row execute function public.check_client_cap();

create index if not exists projects_agency_client_email_idx
	on public.projects (agency_id, lower(client_email));

-- ---------------------------------------------------------------------------
-- 2. Storage cap: aggregate bytes per studio across all projects.
-- ---------------------------------------------------------------------------
create or replace function public.check_storage_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
	v_agency_id uuid;
	v_plan text;
	v_cap bigint;
	v_used bigint;
begin
	select p.agency_id into v_agency_id
	  from public.projects p
	 where p.id = new.project_id;
	if v_agency_id is null then
		return new;
	end if;

	-- Serialize concurrent uploads per studio.
	select u.plan into v_plan
	  from public.users u
	 where u.id = v_agency_id
	 for update;

	-- bigint literals: plain integer arithmetic would overflow 32-bit.
	v_cap := case v_plan
		when 'solo' then 25::bigint * 1024 * 1024 * 1024
		when 'studio' then 100::bigint * 1024 * 1024 * 1024
		when 'whitelabel' then 500::bigint * 1024 * 1024 * 1024
		else 25::bigint * 1024 * 1024 * 1024
	end;

	select coalesce(sum(f.file_size), 0) into v_used
	  from public.project_files f
	  join public.projects p on p.id = f.project_id
	 where p.agency_id = v_agency_id;

	if v_used + coalesce(new.file_size, 0) > v_cap then
		raise exception 'STORAGE_CAP_EXCEEDED: plan % allows % bytes, % already used',
			coalesce(v_plan, 'unknown'), v_cap, v_used;
	end if;

	return new;
end;
$$;

comment on function public.check_storage_cap() is
	'Enforces the per-plan studio-wide storage cap (Solo 25 GB / Studio 100 GB / White-Label 500 GB) on file insert. Aggregate across all projects; released files and client uploads count.';

drop trigger if exists trg_storage_cap on public.project_files;
create trigger trg_storage_cap
	before insert on public.project_files
	for each row execute function public.check_storage_cap();

create index if not exists projects_agency_id_idx
	on public.projects (agency_id);
