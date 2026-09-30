-- 018_project_files_deleted_at.sql
--
-- Soft delete for vault files. Deleting a file now moves it to trash
-- (deleted_at set) instead of destroying the storage bytes and the row.
-- The studio can restore from trash or permanently delete; every
-- file-listing query filters deleted rows out, so a trashed file can
-- never be shown, downloaded, previewed, or released on payment.
-- Storage bytes are only removed on permanent delete.

alter table public.project_files
  add column if not exists deleted_at timestamptz;

-- Fast trash listing per project.
create index if not exists idx_project_files_deleted_at
  on public.project_files (project_id, deleted_at)
  where deleted_at is not null;
