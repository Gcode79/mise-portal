# Mise release decision package — 2026-12-19

Consolidates every outstanding Mise release decision into one evidence-backed
package for the owner. All authorized preparation is complete. No gate is
bypassed. The MER-023 scoped hold is preserved. Zero expenditure throughout.

## Decision 1 — MER-024 isolated staging activation

- **Decision:** authorize (or defer) the manual staging acceptance run per
  `docs/mer024.md` (on `codex/mer024-reconciled` @ `f0a87f7`).
- **Evidence base:** config audit complete
  (`integration-and-staging-prep-20261219.md` §2): `STRIPE_MODE=test`, staging
  Supabase `zglgvfnhsrhobhimudrm`, staging workers.dev URL, three monthly TEST
  prices, annual placeholders inert, inert `portal-events-staging` queue,
  `PAID_SIGNUP_STAGING_TEST` absent from wrangler.toml. MER-024 independent
  offline QA: PASS containment/reconciliation only (87/87 + 7/7 probes).
- **Preconditions:** (1) explicit founder authorization for the isolated run;
  (2) isolated access confirmed (Supabase staging SQL editor, Stripe test
  mode, `mise-portal-staging` wrangler deploy); (3) exclusive staging slot.
- **Execution outline (from the runbook):** `staging-065-check.sql` (read-only
  transaction) → tracked staging migration runner → flag lifecycle (enabled on
  `mise-portal-staging` only, removed immediately after, signup containment
  re-verified) → synthetic-account journeys (bound checkout, paid state,
  persisted identity, cancellation, duplicate/stale deliveries, genuine
  replacement, failed payment + recovery) → `billing_reconciliation` log
  review → redacted evidence retained.
- **Rollback:** restore prior staging worker version; additive columns never
  dropped (runbook doctrine); staging DB isolated (synthetic data only).
- **Success criteria:** 065 check applied + unchanged account counts +
  reconciled exceptions; every synthetic journey matches persisted row +
  Stripe claims + isolated notification counts; mismatched-owner and
  simultaneous-replacement cases behave per runbook (escalate, never
  auto-cancel/refund/grant).
- **After:** evidence filed on this branch; Decision 2 becomes gradeable.

## Decision 2 — Findings 1+3 release sequencing

- **Scope (recovered, prompt-history entry 4 §4):** MER-021/022/024/025
  cluster; MER-023 scoped hold preserved; venture not globally blocked.
- **Current state:** both findings fixed in candidate `1a37629`; independent
  grade PASS (4/4 requirements, 6/6 hash pins, 45/45 + 12/12 probes); local
  verification green (1338/1338, svelte-check 0/0, build exit 0).
- **Option A (recommended):** release the candidate as-is once Decision 1
  staging passes. Fastest critical technical release; the existing grade
  applies exactly to these bytes.
- **Option B:** integrate `codex/mer024-reconciled` (`f0a87f7`: webhook
  delivery reconciliation + identity preflight + MER-100/101 claims) first,
  then release the integrated bytes. Requires FRESH independent QA of the
  merged bytes — pins filed (`+server.js 6460010A…`,
  `cancellation-journey F0587A7D…`, other four unchanged). Clean merge
  verified (base `ca0feb6`, merged tree `bde6476c`).
- **Recommendation:** A first (critical release priority), then B as a
  follow-up release with its own QA.
- **Rollback:** revert PR on main; Lane B is mechanical (test → migrate →
  deploy → smoke); migrations additive (no drops).
- **Verification criteria:** Lane B green; post-deploy criteria = Decision 6.

## Decision 3 — MER-027 integration and fresh QA requirements

- If Decision 2 Option B (or any later integration): the integrated candidate
  requires a **fresh independent grade against the exact integrated bytes**
  (merged pins above). The 2026-12-19 grading brief is the reusable template
  (frozen criteria from `qa/MER-021` review docs; hash pins; targeted suites +
  appended probes; isolated worktree; synthetic-only limitations stated).
- Prerequisites: Decision 1 complete; integration merge executed by the
  owner; fresh grade PASS.
- The graded candidate `1a37629` remains preserved and releasable under
  Option A regardless.

## Decision 4 — PR, merge and deployment authorization

Proposed sequence (each step needs owner authorization; none taken here):

1. `chore/deps-context-guard-20261219` (tip `c306881` + Control 5 commit):
   low-risk workflow controls; PR → CI → merge. No environment impact;
   draft-gate compliant.
2. Candidate `1a37629`: open **draft** PR (Mise CI runs; staging chain
   skipped per the draft gate) → Decision 1 manual staging run (the automatic
   PR lane is NOT a substitute, per `docs/mer024.md`) → mark ready → staging
   lane fires (CI + staging migration + staging deploy + URL comment) →
   staging verification → merge (Lane B deploys automatically).
3. Integration branch (if Option B): separate PR + fresh QA + its own staging
   verification.

- Gates preserved: CI green on every lane; staging verification before merge;
  MER-023 untouched; no direct pushes to main (ruleset).
- Owner actions required: PR creation, ready-for-review transition, merge
  approvals.

## Decision 5 — Rollback readiness

- **Code:** revert PR on main → Lane B redeploys the reverted state; or Lane
  C `workflow_dispatch` redeploy of a chosen commit (existing mechanism).
- **Workers:** Cloudflare version history permits immediate rollback to the
  prior version (Lane B smoke already records deployment diagnostics).
- **Database:** all December migrations are additive (065 = additive columns
  + policies); rollback doctrine: never drop additive columns.
- **Staging:** restore prior staging worker; staging DB isolated (synthetic).
- **Stripe:** no destructive Stripe operations in any candidate path —
  webhooks claim/reconcile only; no auto-cancel/refund/grant (MER-024 QA +
  runbook escalation rule).
- Readiness verified from repository evidence. A live rollback rehearsal is
  optional and NOT executed (no production contact without authorization).

## Decision 6 — Production verification criteria (post-deploy)

- **Automated (Lane B):** suite green; migrations applied; deploy succeeded;
  smoke: `miseportal.com/` 200; guest project page 200 with `intake-zone`
  marker and NO `amount_paid`/`invoice_number`/`file_name` leakage; `/login`
  200; deployment diagnostics recorded.
- **Manual (owner/authorized session, post-deploy):** 30s tail clean; webhook
  health view shows no unmatched-event spike; dunning queue coherent;
  paid-signup and Pay Now journeys spot-checked; Umami receiving events;
  `account_id` pin intact in wrangler.toml.
- **Classification:** results filed on this branch; "production-verified"
  only after the above pass. Demonstrated effectiveness remains a separate,
  later classification (field outcomes), never inferred from deployment.

## Preserved holds

- **MER-023 scoped hold** (recovered registry scope, entry 4 §4) — untouched.
- All other release restrictions unchanged.
