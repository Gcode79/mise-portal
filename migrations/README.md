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

## Numbering notes

- `020` does not exist and never has in this repo's history (verified
  against `git log --all`): the sequence runs 019 → 021. The gap is
  permanent — do not reuse 020 for a future migration.
- The pre-runner base files `0_base_functions.sql`,
  `00_base_functions_align.sql` and `000_base_schema.sql` share the
  numeric value 0 in three zero-padded spellings; they are recorded
  history predating the conflict guard in `scripts/migrateLogic.mjs`.
- Every other version number and every stem (the part after `NNN_`)
  must be unique. `planRun` rejects duplicate stems and duplicate
  numeric versions (so `066_x` alongside `66_y` halts the run) instead
  of letting ledger matching silently skip a file.

## The record-only three

`056_no_card_trial.sql`, `057_feature_flags_seed.sql`,
`058_ui_mirror_retire.sql` were applied on 2026-10-27 via the Supabase
MCP's raw-SQL path, which writes no ledger row. By Joshua's ruling
(2026-10-29, option ii) the runner records them — ledger row inserted,
DDL **not** re-executed — so the ledger states the truth. See
`RECORD_ONLY_PREFIXES` in `scripts/migrateLogic.mjs`.
