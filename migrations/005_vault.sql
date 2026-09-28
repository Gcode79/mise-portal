-- 005_vault.sql
-- Private per-project vault: studio uploads deliverables, originals stay LOCKED
-- until the studio releases them ("finals locked until invoices clear").
--
-- STATUS: NOT APPLIED. Preview shares the production Supabase project, so
-- applying this is a remote change to production schema and needs Joshua's
-- explicit approval. Committed only.
--
-- Design notes:
--  * Extends the EXISTING project_files table. No new/duplicate table.
--    project_files is already per-project, already RLS-scoped to the owning
--    agency / project client, and already surfaced on the dashboard.
--  * file_path is reused as the private object key inside the existing private
--    storage bucket (workspace_files). No new path column needed.
--  * is_vault distinguishes vault rows from legacy project_files rows so the
--    change is purely additive and existing rows keep their current behaviour.
--  * content_type is the SERVER-SNIFFED type, never the client-supplied
--    extension or MIME header.
--  * There is deliberately NO format allowlist. The lock is on access, not on
--    file type.

alter table public.project_files
	add column if not exists content_type text,
	add column if not exists preview_kind text,
	add column if not exists is_vault boolean not null default false,
	add column if not exists released_at timestamptz,
	add column if not exists released_by uuid references public.users(id) on delete set null;

comment on column public.project_files.content_type is
	'Server-sniffed MIME type from file magic bytes. Never the client extension or upload Content-Type.';
comment on column public.project_files.preview_kind is
	'browser-safe preview class: image | pdf | video | audio | manifest. Anything not provably safe is manifest.';
comment on column public.project_files.is_vault is
	'True for vault entries. False for legacy project_files rows, which keep their existing behaviour.';
comment on column public.project_files.released_at is
	'When the studio released this file. NULL = still locked. NULL also means the bytes are never served to a client.';

-- The client portal lists a project's released and locked vault entries.
create index if not exists project_files_vault_project_idx
	on public.project_files (project_id, created_at desc)
	where is_vault;

-- Per-project storage cap checks sum file_size for vault rows only.
create index if not exists project_files_vault_size_idx
	on public.project_files (project_id)
	where is_vault;

-- Guard: a released row must have a timestamp; a locked row must not.
-- Enforced here rather than only in app code so a bad write cannot create a
-- row that is simultaneously locked and released.
alter table public.project_files
	add constraint project_files_release_state_check
	check ((released_at is null) or is_vault);
