-- 054: project_message_reads — read receipts for in-portal messaging
-- INSERT-only, no UPDATE/DELETE (same immutable-ledger model as project_messages).
-- One row per (message, reader): proves the OTHER side opened the thread and saw
-- the message. Powers the "nobody could deny they got it" transcript.
-- project_id is denormalized (like sender_name on messages) so the transcript
-- export stays a two-table query with no per-row project lookup.
-- Follows the grant contract: REVOKE ALL -> ENABLE RLS -> POLICYs -> minimal GRANTs.

create table if not exists public.project_message_reads (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.project_messages(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  reader_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  constraint project_message_reads_unique unique (message_id, reader_id)
);

comment on table public.project_message_reads is
  'Read receipts for project messages. INSERT-only: one row per (message, reader).';

-- Optimize the transcript query: receipts per project, newest first
create index if not exists idx_project_message_reads_project
  on public.project_message_reads (project_id, read_at desc);

-- Look up "did X read message Y" without scanning
create index if not exists idx_project_message_reads_lookup
  on public.project_message_reads (message_id, reader_id);

-- Lock down
revoke all on public.project_message_reads from public, anon, authenticated;
alter table public.project_message_reads enable row level security;

-- SELECT: inherit access from the projects table.
-- If you can see the project, you can see its read receipts.
create policy "Users can view read receipts for their projects"
  on public.project_message_reads for select
  to authenticated
  using (exists (select 1 from public.projects where projects.id = project_message_reads.project_id));

-- INSERT: must be the actual reader, and they must have access to the project.
-- Recording reads of the OTHER side's messages is enforced in the API layer
-- (the endpoint only ever inserts receipts for messages you did not send).
create policy "Users can insert their own read receipts"
  on public.project_message_reads for insert
  to authenticated
  with check (
    auth.uid() = reader_id and
    exists (select 1 from public.projects where projects.id = project_message_reads.project_id)
  );

-- No UPDATE or DELETE policies intentionally created (immutable).

grant insert, select on public.project_message_reads to authenticated;
