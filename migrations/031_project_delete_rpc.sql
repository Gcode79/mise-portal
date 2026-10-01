-- 031_project_delete_rpc.sql
--
-- Atomic project deletion.
--
-- The project-settings "Delete project" action used to wipe child tables
-- with sequential admin-client deletes and no transaction: a failure
-- mid-loop left a partially deleted project (the old error text even
-- claimed "nothing else was removed", which was false), and storage
-- cleanup failures were only logged while the project row was still
-- deleted. This migration moves the wipe into one SECURITY DEFINER
-- transaction with every guard re-verified inside it.
--
-- What public.delete_project does, in a single transaction:
--   1. Locks the project row (FOR UPDATE) — serializes concurrent deletes
--      and closes the TOCTOU gap between the app-layer guard checks and
--      the wipe.
--   2. Re-verifies ownership inside the transaction: the actor must be an
--      admin, or an agency whose id matches the project's agency_id.
--   3. Re-verifies the typed-name confirmation against the locked row.
--   4. Re-checks the financial guard: any paid invoice aborts the delete.
--      Money history is never destroyed by a project delete.
--   5. Records every storage object referenced by project_files rows (vault
--      uploads; file_path is the object key in the workspace_files bucket)
--      into the project_storage_cleanup ledger — atomically with the row
--      deletes, so the wipe and its cleanup record cannot diverge.
--      (There is no workspace_files TABLE — workspace_files is the bucket
--      name. An earlier implementation confused the two and queried a
--      phantom table, so no storage object was ever cleaned. Corrected
--      here: the only file-metadata table is project_files.)
--   6. Deletes all child rows in explicit order, then the project row —
--      including deliverables (legacy approval rows; file_url is a plain
--      URL, not a storage object, so rows are deleted without ledgering).
--      Any error rolls the whole transaction back: partial deletion is
--      impossible, and the caller can report "nothing was changed" honestly.
--
-- Storage objects themselves are deleted asynchronously. The server
-- attempts cleanup immediately after a successful delete, and
-- POST /api/cron/storage-cleanup (Bearer CRON_SECRET) sweeps anything
-- left pending. The ledger is the record: orphaned objects are tracked,
-- retryable work — never silent.
--
-- Security contract (the 024/025 lesson):
--   * SECURITY DEFINER with SET search_path = public.
--   * EXECUTE revoked from public AND from anon, authenticated (Supabase
--     default privileges grant EXECUTE to anon/authenticated as separate
--     roles, so all three revokes are required), granted to service_role
--     only. The server calls it through getAdminClient(); the RPC
--     re-verifies the actor's ownership itself, so a compromised
--     app-layer check alone cannot drive a delete.
--
-- Idempotent: CREATE OR REPLACE on the function; CREATE TABLE IF NOT
-- EXISTS on the ledger. Re-running is safe.

-- 1. Cleanup ledger. No FK to projects: the project row is already gone by
-- the time these rows are processed. RLS enabled with no policies
-- (deny-by-default, same as processed_stripe_events): only service_role
-- touches it.
create table if not exists public.project_storage_cleanup (
	id uuid primary key default gen_random_uuid(),
	project_id uuid not null,
	bucket text not null,
	object_path text not null,
	status text not null default 'pending'
		check (status in ('pending', 'processing', 'done', 'failed')),
	attempts integer not null default 0,
	last_error text,
	created_at timestamptz not null default now(),
	updated_at timestamptz not null default now()
);

alter table public.project_storage_cleanup enable row level security;

create index if not exists project_storage_cleanup_status_idx
	on public.project_storage_cleanup (status, created_at);

comment on table public.project_storage_cleanup is
	'Storage objects orphaned by project deletion. The delete_project RPC inserts one row per object in the same transaction as the row wipe; POST /api/cron/storage-cleanup deletes the objects and marks rows done. Pending/failed rows are tracked, retryable work — never silent.';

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
	v_role text;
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

	-- 2. Ownership, re-verified inside the transaction.
	select role into v_role from public.users where id = p_actor_id;
	if v_role is distinct from 'admin'
		and not (v_role = 'agency' and v_project.agency_id = p_actor_id) then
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
