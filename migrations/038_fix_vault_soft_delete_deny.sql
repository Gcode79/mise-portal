-- Migration 038: fix vault soft-delete deny logic (GAP 1)
--
-- BUG: Migration 036's storage_vault_file_readable() had inverted soft-delete
-- logic in the live database. The `deleted_at is null` filter was ANDed inside
-- the blocker test, meaning a soft-deleted row could never trigger the deny.
-- Result: trashed files (even trashed + never released/unpaid) remained
-- readable by clients via the Storage API — the core vault promise inverted.
--
-- FIX: Soft-delete is now a separate explicit deny term, ORed at the top
-- level. Any file with deleted_at IS NOT NULL is denied, regardless of
-- released_at, suspension, or lock state.
--
-- This migration re-applies the correct function definition from 036
-- (which has the proper OR structure) to ensure the live database matches.

create or replace function public.storage_vault_file_readable(p_object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.project_files pf
    where pf.file_path = p_object_name
      and (
        -- DENY 1: soft-deleted → never readable via RLS, for anyone.
        -- This is a separate OR term, not a filter inside the blocker.
        -- A trashed file is denied even if released, even if never locked.
        pf.deleted_at is not null
        or (
          pf.deleted_at is null
          and (
            -- DENY 2: suspended project blocks client-leg callers entirely.
            -- Studio/admin bypass: they keep full access per 033.
            (
              public.storage_project_suspended(pf.project_id)
              and not public.storage_is_studio_or_admin(pf.project_id)
            )
            or (
              -- DENY 3: locked vault file — only studio/admin may read.
              pf.is_vault = true
              and pf.released_at is null
              and not public.storage_is_studio_or_admin(pf.project_id)
            )
          )
        )
      )
  );
$$;

revoke all on function public.storage_vault_file_readable(text) from public, anon, authenticated;
grant execute on function public.storage_vault_file_readable(text) to authenticated;

-- Verify the fix is in place
do $$
declare
  v_def text;
begin
  select pg_get_functiondef(oid) into v_def
  from pg_proc
  where proname = 'storage_vault_file_readable'
    and pg_function_is_visible(oid);
  
  if v_def not like '%pf.deleted_at is not null%or%' then
    raise exception 'Migration 038 verification failed: soft-delete deny term not found in function definition';
  end if;
  
  raise notice 'Migration 038 applied: soft-delete deny logic corrected';
end $$;
