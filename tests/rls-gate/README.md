# RLS tenant-isolation gate

A CI gate that proves the Mise Supabase schema's row-level security
actually isolates tenants — not just that the policies exist.

## What it does

`run.sh` builds the full schema from `migrations/` (in the migrate
runner's order: numeric prefix, name tiebreak) on a **disposable**
PostgreSQL 16, seeds two fixture studios plus a client and an admin
(`fixtures.sql`), and runs the hand-written pgTAP suite
(`010_tenant_isolation.sql`, 23 assertions). The suite is written from
the intended policy semantics — chiefly `003_rls_hardening.sql` — and
asserts:

- an agency can select/insert/update its own projects, and a project
  client can select but not update them;
- child rows (files, milestones, activities, deliverables, messages)
  follow the parent project's tenancy;
- **cross-tenant isolation**: another agency gets zero rows on
  select, zero effect on update/delete, and an RLS rejection when
  inserting a project owned by someone else;
- anonymous callers see nothing (the 2026-09-26 P0-3 class);
- service-role-only tables deny authenticated users outright
  (invoices: migration 006 revokes the grant) and stay readable by
  `service_role`;
- `users.role` is not writable by `authenticated` (P0-2).

The gate database is thrown away after the run. Nothing here ever
touches a real Supabase project or production.

## How it works

- `shim.sql` recreates the smallest Supabase platform surface the
  migration chain assumes (roles, `auth.uid()`/`auth.jwt()`, the
  `storage` schema, default grants) on plain PostgreSQL. Test-only.
- Test identities use the adopted **supabase-test-helpers** (vendored
  under `vendor/`, see `vendor/VENDOR.md`): `tests.create_supabase_user`
  in the fixtures, `tests.authenticate_as` in the suite.
- pgTAP 1.3.2 provides the assertions (Debian package
  `postgresql-16-pgtap`; in `--docker` mode the harness installs it
  inside the disposable container).
- After the gate, the harness runs **rlsautotest** (pinned 0.7.1) as a
  *supplement*: it emits its generated suite, which is run and
  reported. Its result never changes the gate's exit code — the
  hand-written suite defines what counts as correct.
  **Known state (2026-11-18, corrected after the first CI runs):**
  rlsautotest's behavior is environment-dependent. With the adopted
  venv's pinned environment (Python 3.12, psycopg 3.3.9) `--emit`
  crashes in `catalog.auth_profile` (`TypeError`, str/bytes) against
  this schema, and the harness reports the supplement UNAVAILABLE.
  In CI (pip-resolved environment) the same 0.7.1 emits and runs its
  generated suite — 146 ok / 12 not ok in the runs attached to the
  opening PR, where all 12 are probes the tool itself classifies
  UNRELIABLE (its seed inserts fail on NOT NULL columns of
  `signature_audit_log` and `terms_acceptances`, error 23502) and
  there are zero bypass findings. The local crash's root cause is
  not isolated beyond the environment difference; it is reported,
  not worked around.

## Running it

CI: the `rls-gate` workflow (`.github/workflows/rls-gate.yml`) runs
the gate in `--docker` mode on PRs that touch `migrations/` or this
directory.

Locally, against any disposable PostgreSQL 16 with pgTAP installed:

```sh
RLS_GATE_DATABASE_URL=postgres://postgres@/rls_gate_local \
    bash tests/rls-gate/run.sh --url
```

## The three-run acceptance protocol

Same job, same fixtures, same test identities:

1. **Baseline** — open/sync the PR (no label). The suite passes.
2. **Deliberate regression** — add the PR label
   `rls-gate:regression`. The job applies
   `regression_loosen_projects_select.sql` to the disposable fixture
   (the blanket `USING (true)` select policy migration 003 removed),
   and the run **fails** — its TAP output names the assertion
   `cross-tenant isolation: agency B cannot select agency A projects`.
3. **Restored** — remove the label and push (an empty commit is
   fine). No test or fixture file changes; the same assertion passes
   again.

## Coverage exclusions (explicit)

- `public.users` row policies: migration 003's comments rely on
  pre-chain "own user select/update" policies that **no migration in
  the chain creates**. On a chain-fresh database `public.users` is
  RLS-enabled with zero policies, so the tenant policies' admin
  bypass branch (an `EXISTS` over `public.users`) cannot fire there.
  The suite therefore does not assert admin-bypass behavior or
  own-row access on `users`; the P0-2 grant assertion (role column)
  *is* covered. A follow-up migration creating the users policies is
  recommended — it is a schema change and deliberately not part of
  this gate.
- `storage.objects` policies (workspace files, vault): not asserted
  by the hand-written suite in this first version.
- RPC bodies, triggers, and app-level authorization: out of scope —
  this gate tests RLS policy behavior only.
