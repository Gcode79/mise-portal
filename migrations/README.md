# Migrations — the standard path

Every schema change ships as a numbered file in this directory and is
applied by the tracked runner. No exceptions, no raw-SQL application of
a numbered migration (untracked SQL is phantom schema drift — Joshua's
doctrine, 2026-10-29).

## The path

1. The migration lands here via a merged PR: `NNN_name.sql`, idempotent.
2. In the deploy session, with `DATABASE_URL` set in the environment
   (the production Postgres connection string — it lives only in the
   deploy environment, never in this repo):
   - `npm run migrate:status` — read the plan first (files vs ledger).
   - `npm run migrate` — applies every unrecorded migration in strict
     numerical order. Each file's SQL and its row in
     `supabase_migrations.schema_migrations` commit in one transaction;
     any failure rolls that file back and halts nonzero.
3. The edge deploy runs `npm run deploy`, which is
   `npm run migrate && npx wrangler deploy` — migrate-first,
   abort-on-fail: a failed migration makes the deploy impossible by
   construction. Paste the migrate output and a `migrate:status`
   read-back into the deploy report.

## The record-only three

`056_no_card_trial.sql`, `057_feature_flags_seed.sql`,
`058_ui_mirror_retire.sql` were applied on 2026-10-27 via the Supabase
MCP's raw-SQL path, which writes no ledger row. By Joshua's ruling
(2026-10-29, option ii) the runner records them — ledger row inserted,
DDL **not** re-executed — so the ledger states the truth. See
`RECORD_ONLY_PREFIXES` in `scripts/migrateLogic.mjs`.
