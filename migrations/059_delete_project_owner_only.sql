-- 059_delete_project_owner_only.sql
--
-- B1 (Joshua's ruling, 2026-10-29): destructive controls are strictly
-- owner-only. Migration 031's delete_project RPC admitted any admin as a
-- deleter of any project; this migration replaces the function with the
-- same body and ONE change — the in-transaction ownership re-verification
-- (step 2) now requires the actor's id to match the project's agency_id,
-- with no admin branch. An admin deleting a project in its own workspace
-- still matches (provisioned projects carry the admin's id as agency_id);
-- inside another studio's project, delete cannot execute — that surface
-- is the read-only support view ("Disabled in read-only support view").
--
-- Everything else is 031 verbatim: row lock, typed-name re-check,
-- paid-invoice guard, storage-cleanup ledgering, ordered child wipe,
-- service_role-only EXECUTE. Idempotent (CREATE OR REPLACE).

-- 2. The atomic delete.
create or replace function public.delete_project(
	p_project_id uuid,
	p_actor_id uuid,
	p_typed_name text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
	v_project public.projects%rowtype;
	v_paid_count integer;
	v_queued integer;
begin
	-- 1. Lock the project row first.
	select * into v_project
	from public.projects
	where id = p_project_id
	for update;

	if not found then
		raise exception 'project % not found', p_project_id;
	end if;

	-- 2. Ownership, re-verified inside the transaction. B1 (2026-10-29):
	-- owner-only, no admin bypass — the actor's id must match the
	-- project's agency_id. An admin deleting inside its own workspace
	-- matches like any owner; inside another studio's project, delete is
	-- blocked (the read-only support view never deletes).
	if v_project.agency_id is distinct from p_actor_id then
		raise exception 'unauthorized: actor % may not delete project %', p_actor_id, p_project_id;
	end if;

	-- 3. Typed confirmation, re-checked against the locked row.
	if btrim(coalesce(p_typed_name, '')) is distinct from btrim(coalesce(v_project.project_name, '')) then
		raise exception 'project name confirmation does not match';
	end if;

	-- 4. Financial guard: any paid invoice blocks deletion.
	select count(*) into v_paid_count
	from public.invoices
	where project_id = p_project_id
		and status = 'paid';
	if v_paid_count > 0 then
		raise exception 'project has paid invoices; archive it instead of deleting';
	end if;

	-- 5. Record storage objects in the cleanup ledger, atomically with the
	-- wipe. project_files.file_path is the object key in the
	-- workspace_files bucket (workspace_files is the bucket name, not a
	-- table — there is no workspace_files table).
	insert into public.project_storage_cleanup (project_id, bucket, object_path, status)
	select p_project_id, 'workspace_files', file_path, 'pending'
	from public.project_files
	where project_id = p_project_id
		and file_path is not null;

	get diagnostics v_queued = row_count;

	-- 6. Explicit ordered wipe, project row last. Any error aborts the
	-- whole transaction. deliverables rows are deleted too (legacy
	-- approval panel); their file_url is a plain URL, not a storage
	-- object, so they are not ledgered.
	delete from public.intake_answers where project_id = p_project_id;
	delete from public.intake_questions where project_id = p_project_id;
	delete from public.contracts where project_id = p_project_id;
	delete from public.retainers where project_id = p_project_id;
	delete from public.project_invites where project_id = p_project_id;
	delete from public.project_members where project_id = p_project_id;
	delete from public.project_milestones where project_id = p_project_id;
	delete from public.project_files where project_id = p_project_id;
	delete from public.deliverables where project_id = p_project_id;
	delete from public.project_activities where project_id = p_project_id;
	delete from public.invoices where project_id = p_project_id;
	delete from public.projects where id = p_project_id;

	-- Number of storage objects queued for cleanup (0 when none).
	return v_queued;
end;
$$;

-- 3. Lock down EXECUTE: service_role only.
revoke all on function public.delete_project(uuid, uuid, text) from public;
revoke all on function public.delete_project(uuid, uuid, text) from anon, authenticated;
grant execute on function public.delete_project(uuid, uuid, text) to service_role;

comment on function public.delete_project(uuid, uuid, text) is
	'Atomic project delete: row lock + ownership/name/paid-invoice guards re-verified in-transaction, ordered child wipe, project row last, storage objects queued in the project_storage_cleanup ledger. SECURITY DEFINER; server (service_role) only.';
