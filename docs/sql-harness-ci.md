# SQL/RLS harness lane — design and promotion path

## Why

`tests/*.sql` (`harness-007/019/021/022.sql`, `storage_vault_rls.sql`)
are the only tests that prove the database actually enforces what the
app assumes: the vault-lock policies (migrations 036/038/040/041 —
confirmed applied in production 2026-10-05/06), the invoice-payment
RPC, trash exclusion on release, refund/dispute states, and
accept-invite. The JS suite (`tests/**/*.mjs`, 1,4xx tests) pins
structure and source text; it cannot execute SQL, so a future
migration or policy edit can silently weaken the core guarantee
while every JS test stays green. The one live API test
(`tests/storage-vault-delete-api.live.mjs`) self-skips without
credentials — a silent skip is not a signal.

## What exists now

`.github/workflows/sql-harness.yml` — **manual `workflow_dispatch`
only**. It never runs on a PR or push, so it cannot false-red a
change today. A maintainer runs it to execute, on a GitHub-hosted
runner:

1. `supabase start` (local stack: Postgres + Auth + Storage) with
   this repo's `migrations/*.sql` copied into `supabase/migrations/`
   — i.e. a **clean replay of 000–065 from empty**, the spike this
   lane exists to answer.
2. Seed the two QA accounts every harness borrows (earliest
   `role='agency'` / `role='client'` rows in `public.users`): real
   Auth users via the local Admin API, then `public.users` rows.
3. `psql -v ON_ERROR_STOP=1` each harness from the repo root
   (the 019/021/022 harnesses `\i`-include their migration files, so
   they need psql and the repo-root working directory).

Out of scope for v1: `tests/invite-rpc-concurrent.py` (targets a live
Supabase URL/keys — needs the same scratch-project decision as the
spike below) and `tests/drawer-harness/` (a browser scenario runner,
not SQL).

## The spike that decides the lane's future

Nobody has yet proven that migrations 000–065 (including the
pre-runner trio `0_/00_/000_`, the timestamp migration, and the
record-only three 056–058, whose files are plain SQL here) replay
cleanly on a fresh local stack. Hosted-Supabase assumptions
(extensions, `auth`/`storage` objects, objects created outside
migrations) may break the replay. The first manual runs answer
which failures are real migration bugs vs local-stack gaps.

Decision tree after the spike:

- **Replay clean + harnesses green** → promote: add the job to
  `ci.yml` as a required check (or a `push`/`pull_request` trigger on
  this workflow), timeboxed; it becomes the gate that stops silent
  RLS regressions.
- **Replay gaps are local-only** (hosted objects the migrations
  assume) → add the minimal stub objects as a `tests/sql-fixtures/`
  preamble applied before replay, re-run until green, then promote
  the same way.
- **Replay needs a hosted scratch project** → run the same steps
  against a dedicated scratch Supabase project via a
  `DATABASE_URL` secret instead of `supabase start`; never against
  production, and the seed step's `example.test` accounts keep it
  synthetic.

## Rules until promotion

- Do not wire this workflow into PR triggers until it has manual
  green runs on a known-good commit — a permanently-red required
  check trains people to bypass gates (see the deploy smoke-check
  history in SETUP-NOTES).
- When a migration touching RLS/policies lands, run this lane
  manually on the branch and paste the result into the PR/deploy
  report, the same way `migrate:status` output is pasted today.
- Any harness failure is a real finding about the schema, not a
  test to be edited green: fix the migration/policy or the harness
  fixture story, in that order of preference.
