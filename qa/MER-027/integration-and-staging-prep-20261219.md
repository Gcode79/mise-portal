# MER-027 integration prep + MER-024 staging audit + Finding 3 resolution — 2026-12-19

Developer-session filings (read-only analysis; no candidate bytes touched;
zero expenditure; no deployment; no secrets handled).

## 1. MER-027 ↔ codex/mer024-reconciled integration analysis

- Merge base: `ca0feb6` (the branches diverge there).
- `git merge-tree --write-tree codex/mer-027-mise-v2-premium origin/codex/mer024-reconciled`
  → **clean merge, no conflicts**; merged tree
  `bde6476c5f7ca215bde152386ed9880a36f43377` (reproducible from the same two
  inputs; the tree object itself may be gc'd).
- SHA-256 of the QA-tracked files **in the merged tree** — pins for the
  independent QA pass the integrated candidate will need:

| File | Merged SHA-256 | vs candidate pin |
| --- | --- | --- |
| src/routes/api/webhooks/stripe/+server.js | 6460010A10F714E1EFC7F6ED24421FD3F3B53D92AA1639C5987701158AC5F351 | CHANGED (B9DB0A6C… + f0a87f7 reconciliation) |
| src/lib/entitlement.js | 1772C5EECAC5C5833D6504C29F33B5ED1658D2DC59D0313C902737844502068E | unchanged |
| tests/cancellation-journey.test.mjs | F0587A7DFD2DB0035938F6F45E18B5C83C73CB14B97CBF0D1EAE5CFAD94CF1C8 | CHANGED (candidate + f0a87f7's 45 lines) |
| tests/entitlement-correction.test.mjs | 97FEE4E0BE93707F2D89DABCD5CF5858B404546EA97A72AA372C23DE0062900F | unchanged |
| tests/stripe-webhook-shapes.test.mjs | CCBE40AAE3409922ABBE0E6D347D3805736226033E73C95DF1187C6B488B8E79 | unchanged |
| migrations/065_users_cancellation_guard.sql | 6B9D020243655851B536BD8EA8646B0FFA2D5ED822B394C2D249D3E9AF48FE1B | unchanged |

- The integrated webhook handler has **not** been independently graded; a
  fresh QA pass against the merged bytes is required before release. The
  merge itself and its sequencing remain **RESERVED (owner decision)**.
- `f0a87f7` adds: webhook delivery reconciliation (unmatched/overlapping
  claims), `docs/mer024.md` runbook, `scripts/staging-065-check.sql`,
  staging-URL strictness in `envConsistency.js`, and 45 lines of
  cancellation-journey tests. `bf9d0d4` (MER-100/101 claims) is also on that
  branch.

## 2. MER-024 staging preparation audit (config side; read-only)

Verified on `origin/codex/mer024-reconciled`:

- `wrangler.toml` `[env.staging]`: name `mise-portal-staging`, `workers_dev`,
  `routes = []` (no custom domains — production routes never inherited),
  inert queue producer `portal-events-staging` (nothing consumes it; a
  staging event can never reach the production queue).
- `[env.staging.vars]`: `STRIPE_MODE = "test"`, staging Supabase URL
  (`zglgvfnhsrhobhimudrm` — matches the docs/mer024.md runbook), staging
  workers.dev URL, publishable key, **three monthly TEST prices**
  (`price_1UiUw…`), annual prices as explicit `PLACEHOLDER` (unusable, per
  runbook).
- `PAID_SIGNUP_STAGING_TEST` is **absent** from wrangler.toml — the flag is
  unset by default, exactly as the independent QA requires.
- Top-level `[vars]` still hold the LIVE price IDs (production config
  untouched).
- `scripts/staging-065-check.sql` present (added by `f0a87f7`; statically
  reviewed by the MER-024 independent QA).
- Migration 065 tracked and hash-pinned (`6B9D0202…`).
- `chore/staging-test-prices-20261202` (`e9e1ff8`) is NOT merged into the
  candidate branch — superseded: `ca0feb6`/`7b32405` wire the staging test
  prices directly (present in `[env.staging.vars]`).

**Remaining for staging acceptance (RESERVED — owner authorization +
isolated access):** the manual run per `docs/mer024.md` — staging SQL editor
(`staging-065-check.sql`), Stripe test-mode verification, the
`PAID_SIGNUP_STAGING_TEST` flag lifecycle (set on `mise-portal-staging` only
under authorization, removed immediately after), synthetic-account journeys,
and `billing_reconciliation` log review. Config-side preparation is complete.

## 3. Finding 3 mapping — resolved with primary evidence

- Direct in-repo evidence: `qa/MER-021/review/mise-independent.md` explicitly
  names the findings — "Finding 1 passes the narrow delayed pre-deletion
  update test… Broader ordering fails…" and **"Finding 3 fails all four fresh
  bound-writer checks on frozen v4. The successor passes email refusal,
  concurrent cancellation and retry, terminal subscription refusal and
  initial identity persistence with stale replay."**
- The README's `F-3 bound` probe is the test "F-3 bound checkout with real
  entitlement writer" — passing in `review/mise-recheck-final.log` (lines
  354–359) and in the candidate suite.
- **Resolution:** Finding 3 = the bound-checkout / entitlement-writer finding
  of the MER-021/022/025 cancellation-integrity workstream (a first purchase
  failing to record the subscription; overlapping-checkout ordering). Fixed
  in the integrated candidate (`e21953b`: `entitlement.js` conditions one
  grant on email + stamp + prior identity; the ordering guards enforce
  authority for overlapping checkouts), independently graded (final QA PASS +
  clock QA superseding the HOLD + the developer-arranged independent grade
  4/4 PASS), and regression-tested (45/45 + 12/12 probes).
- **Release status: NOT released** — the candidate is unmerged; MER-024
  staging acceptance and the merge decision are reserved.
- Mapping confidence: high (~0.9) that "Findings 1 and 3" refers to this
  register — it is the only in-repo register naming both numbers explicitly.
  Documented alternatives: (a) the W3-2 walk register (Nov 1: Finding 1 =
  default payment method, Finding 3 = comped amount due — both merged and
  released Nov 1, `d73c295`); (b) the December audit register in which
  PR #215 titles ENG-12 "Finding 1" (merged to main). No outstanding
  engineering work is hidden under any of the three registers; which one the
  directive's author intended is owner knowledge.

## 4. Classification (founder directive §F)

- Independent QA of the integrated `+server.js` bytes: **independently
  verified** (developer-arranged fresh-context pass; founder-executed
  independence remains reservable). See `independent-grade-20261219.md`.
- Integration prep analysis + staging audit: **implemented** (read-only
  analysis, filed here); staging activation itself **not authorized**.
- Finding 3: mapping **resolved** (confidence ~0.9); fix **locally verified**
  and **independently verified**; production-verified **N/A** (unreleased).
- Preventive controls (`chore/deps-context-guard-20261219` @ `97e1a03`):
  **implemented + locally verified** (12/12 test matrix in
  `docs/engineering-controls.md`); demonstrated-effective **pending** CI on a
  PR (no PR — reserved) and incident-free operation.
- Premium V2: no in-repo scope artifact for further MER-027 work was found;
  the candidate is feature-complete against available evidence. Further V2
  work requires a spec/ticket (owner) — none invented.
