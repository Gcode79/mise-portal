-- 052: project_messages — in-portal studio/client messaging
-- Immutable: INSERT-only, no UPDATE/DELETE.
-- Denormalized sender_name to eliminate edge joins on every poll.
-- Body capped at 2000 chars via CHECK constraint.
-- SELECT/INSERT inherit access from the projects table RLS:
--   if you can see the project, you can see the thread.
-- Follows the grant contract: REVOKE ALL -> ENABLE RLS -> POLICYs -> minimal GRANTs.

create table if not exists public.project_messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  sender_role text not null check (sender_role in ('studio', 'client')),
  sender_name text not null,
  body text not null check (char_length(trim(body)) > 0 and char_length(body) <= 2000),
  created_at timestamptz not null default now()
);

comment on table public.project_messages is
  'In-portal messaging between studio and client. INSERT-only: no UPDATE/DELETE.';

-- Optimize for the polling query: newest first per project
create index if not exists idx_project_messages_thread
  on public.project_messages (project_id, created_at desc);

-- Lock down
revoke all on public.project_messages from public, anon, authenticated;
alter table public.project_messages enable row level security;

-- SELECT: inherit access from the projects table.
-- The subquery respects projects RLS for the current user, so if they
-- cannot see the project, EXISTS returns false and the thread is hidden.
-- No cross-project leakage possible without projects-table access.
create policy "Users can view messages for their projects"
  on public.project_messages for select
  to authenticated
  using (exists (select 1 from public.projects where projects.id = project_messages.project_id));

-- INSERT: must be the actual user, and they must have access to the project.
create policy "Users can insert their own messages"
  on public.project_messages for insert
  to authenticated
  with check (
    auth.uid() = sender_id and
    exists (select 1 from public.projects where projects.id = project_messages.project_id)
  );

-- No UPDATE or DELETE policies intentionally created (immutable).

grant insert, select on public.project_messages to authenticated;
