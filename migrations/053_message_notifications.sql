-- 053: message_notifications — digest bookkeeping for project_messages.
-- Adds notified_at so the message-digest cron can sweep unnotified messages
-- exactly once. The digest job runs with the service role (bypasses RLS);
-- that UPDATE is the one sanctioned mutation on an otherwise INSERT-only
-- table. No UPDATE/DELETE policy is granted to any user role, so the
-- immutability guarantee for studio/client traffic stands.

alter table public.project_messages
  add column if not exists notified_at timestamptz default null;

comment on column public.project_messages.notified_at is
  'Set by the message-digest cron after the notification email is accepted. NULL = not yet notified.';

-- Fast sweeps: the digest cron only ever looks at unnotified rows.
create index if not exists idx_unnotified_messages
  on public.project_messages (project_id)
  where notified_at is null;
