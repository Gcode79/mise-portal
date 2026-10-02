-- 034_storage_project_access_grant.sql
--
-- 032 created storage_project_access() as SECURITY DEFINER but revoked
-- EXECUTE from authenticated. The workspace_files RLS policies call this
-- function, so every authenticated storage operation raised 42501
-- (permission denied for function). This grants EXECUTE back to
-- authenticated. Safe: the function takes only a project UUID and returns
-- a boolean; it leaks no data and grants nothing by itself.

grant execute on function public.storage_project_access(uuid) to authenticated;
