# MER-027 candidate verification + continuation checkpoint — 2026-12-19

**Developer verification record — NOT independent QA.** Filed by the OpenCode
Desktop session that resumed after the previous executor went inactive
(last git activity 2026-12-19 20:05:55 HST; no executor processes remained).
All work local and zero-cost. No deployment, no production contact, no
staging access, no secrets handled.

## Candidate under verification

- Branch: `codex/mer-027-mise-v2-premium` @ `1a37629` (tip; local == origin)
- Base: `main` @ `6010fb2`; the candidate is 7 commits ahead:
  - `e21953b` Guard subscription ownership and cancellation ordering in integrated candidate (MER-021/022/025)
  - `7b32405` Complete MER-024 staging price wiring and compatibility fixes
  - `ca0feb6` fix(MER-024): staging-only paid-signup test escape hatch with strict authorization
  - `2f7dbc2` feat: integrate hero-vault-demo into Mise V2 hero
  - `5bf2051` fix: restore vault animation class binding selector
  - `ff0e9fa` chore(hero): refine vault motion and accessibility static states
  - `1a37629` fix(env): attach JSDoc param/return types to isStagingPaidSignupTestAuthorized (docs only)

## Verification commands and actual results

Environment: Windows, Node v26.15.0 (QA evidence used Node 24.22.3 — noted
as a difference; results agree).

1. QA-prescribed targeted suite:
   `node --test --import ./tests/helpers/register-alias.mjs tests/cancellation-journey.test.mjs tests/entitlement-correction.test.mjs tests/stripe-webhook-shapes.test.mjs`
   → **45/45 pass** — matches the supplied-check count in
   `qa/MER-021/review/mise-clock-qa.md`, and includes the committed
   `grace race` regression test (tests/cancellation-journey.test.mjs:903).
2. Full suite: `npm test` → **1338/1338 pass, 0 fail, 0 skipped** (309
   suites). Re-run after the node_modules repair described below; identical
   result to the pre-incident run.
3. `npm run check` (svelte-kit sync + svelte-check) → **0 errors, 0 warnings**.
4. `npm run build` → **exit 0**; 384 SSR + 287 client modules transformed;
   `.svelte-kit/cloudflare/_worker.js` present (verified with Test-Path;
   wrangler.toml `main` points there). The verified run happened in the
   MAIN working tree at `1a37629`, after the four orphaned vite dev servers
   were terminated — they had held the locks that caused the earlier
   main-tree build failure (EPERM in `closeBundle` cleanup on
   `.svelte-kit\cloudflare` and the rolldown native binding). Environmental,
   not a candidate defect.
   Provenance correction (same day, second pass): an isolated temporary
   worktree of `1a37629` with a fresh `npm ci` was prepared so the build
   could run away from the dev-server locks, but the verified exit-0 build
   ran in the main tree; the worktree copy was removed without building.
   Full build log retained as untracked `build-log.txt` in the main tree.

## SHA-256 pins at 1a37629 (QA-tracked files)

| File | SHA-256 | vs mise-clock-qa pin |
| --- | --- | --- |
| src/routes/api/webhooks/stripe/+server.js | B9DB0A6C8D8171B97C85F6AF422126A70EEFEFD17F057D3FC6F170E7D9D1E289 | DIFFERS |
| src/lib/entitlement.js | 1772C5EECAC5C5833D6504C29F33B5ED1658D2DC59D0313C902737844502068E | matches |
| tests/cancellation-journey.test.mjs | 6777CE26A188B1FEEBD256F896251BB8510B835F396F8A529D6BDF2955201D1E | matches |
| tests/entitlement-correction.test.mjs | 97FEE4E0BE93707F2D89DABCD5CF5858B404546EA97A72AA372C23DE0062900F | matches |
| tests/stripe-webhook-shapes.test.mjs | CCBE40AAE3409922ABBE0E6D347D3805736226033E73C95DF1187C6B488B8E79 | matches |
| migrations/065_users_cancellation_guard.sql | 6B9D020243655851B536BD8EA8646B0FFA2D5ED822B394C2D249D3E9AF48FE1B | matches |

The `+server.js` difference is expected: the candidate is the INTEGRATED
version (merged with main's webhook corrections from PR #215–#218), while
the QA pin covered the isolated reviewed successor. Code read confirms every
QA-prescribed guard is present at `1a37629`: optimistic-concurrency sync
write conditioned on the guard-read facts (lines 861–871), and the
past_due clock init requiring observed user id, just-synced subscription
id, null cancel stamp, past_due status, and null clock (lines 890–901).
Behavioural coverage: the 45/45 targeted suite above. **Independent
re-verification of the integrated bytes remains an open QA step before
release** — this record does not substitute for it.

## QA chain status (recovered)

- `qa/MER-021`: final independent recheck (`review/mise-final-qa.md`) = PASS
  for ordering/ownership fixes with a separate late-write grace-clock HOLD;
  the HOLD is superseded by `review/mise-clock-qa.md` = PASS (45/45 supplied
  checks + 12/12 appended probes), "No authorization, deployment or
  production decision follows."
- `qa/MER-024` (`mer024-independent.md`): PASS for local containment and
  reconciliation checks only (87/87 targeted + 7/7 direct action probes)
  against `f0a87f7` on `codex/mer024-reconciled`. Staging acceptance not
  performed. Flag `PAID_SIGNUP_STAGING_TEST` must stay unset pending
  isolation + specific authorization.
- This record adds developer-side verification of the integrated candidate
  at `1a37629` only.

## Remaining release gates (reserved — owner / staging authorization)

1. **MER-024 isolated staging acceptance** per `docs/mer024.md` (on
   `codex/mer024-reconciled`): Supabase staging project `zglgvfnhsrhobhimudrm`,
   `scripts/staging-065-check.sql`, Stripe test-mode verification, and the
   `PAID_SIGNUP_STAGING_TEST` flag lifecycle (unset by default; enabled only
   on `mise-portal-staging` under explicit authorization, then removed).
   Not authorized and not performed in this session.
2. **Integration decision**: `codex/mer024-reconciled` (`f0a87f7`: webhook
   delivery reconciliation + identity preflight + MER-100/101 claims) is NOT
   part of the mer-027 candidate; the branches diverge at `ca0feb6`.
   Integrating it changes money-path bytes and would require fresh QA of the
   result. Sequencing decision reserved.
3. **PR / merge / deploy**: reserved owner decisions. Production deployment
   status of the main merges (PR #215–#218, #223, #224) is not verifiable
   from this environment (gh unauthenticated, GitHub API unreachable from
   tooling); check GitHub Actions "Deploy" Lane B run history.

## Resume checkpoint (state as of 2026-12-19 ~20:45 HST)

- Local branches, all in sync with origin: `main` 6010fb2;
  `codex/mer-024-staging-validation` ca0feb6; `codex/mer-027-mise-v2-premium`
  1a37629; `codex/mer-021-qa-evidence` acaece6 (+ this commit).
  Remote-only: `codex/mer024-reconciled` f0a87f7.
- Main working tree clean. Untracked artifacts preserved, not deleted:
  `=` (0-byte stray from a redirect mishap, 19:43),
  `src/routes/+page.svelte.remote` (backup; differs from the committed
  `+page.svelte` by exactly the one vault-glow reduced-motion line — no
  unsaved work), `test-results/` (stale Playwright artifact).
- Environment incident, recorded for honesty and prevention: a mistargeted
  `npm ci` (wrong working directory) partially deleted the main tree's
  node_modules; four orphaned vite dev servers (started 12:44/13:31/14:25/
  14:58 by earlier sessions) held locks on the rolldown native binding and
  `.svelte-kit`, blocking repair and causing the main-tree build EPERM. All
  four orphans were terminated (evidence they were orphans: no agent
  processes attached; executor git activity ended 20:05:55), node_modules
  was reinstalled cleanly, and the suite + svelte-check were re-verified
  green. One dev server (`npm run dev -- --host`) was restarted to restore
  the pre-incident environment. The damaged tree is retained at
  `node_modules.broken-20261219` for forensics; safe to delete after a
  reboot. Prevention: always pass an explicit working directory for
  worktree-scoped npm commands; never run npm ci while a dev server holds
  node_modules.
- Other venture repos were NOT present on this machine at resume.
  `Sofrito-Studio` and `impossible-interiors` were freshly cloned from
  origin for recovery assessment only; no modifications were made there in
  this session. Per project isolation, modifications there require sessions
  scoped to each repo directory.
- Zero expenditure: no billable probes, no new services, no secret handling.

## Findings 1 / 3 status (recovered from primary evidence)

- **Finding 1 (ENG-12, Stripe grace-period race):** fixed in `2348d00`,
  merged to main via PR #215 (`180e2c4`). Its late-write successor defect
  (found in final independent recheck) is fixed in the integrated candidate
  and the QA hold is superseded (`mise-clock-qa.md`). Production deployment
  status: not verifiable from this environment.
- **Finding 3:** no literal findings registry exists in this repo or on this
  machine. Best-evidenced mapping (confidence ~0.75 — flagged): the
  MER-021/022/025 bound-account / cancellation-ordering finding (the
  `qa/MER-021` README references the `F-3 bound` probe; defect = "a first
  purchase failed to record the subscription"). Status: fixed and
  regression-tested in the integrated candidate (`e21953b`), 45/45 passing
  here, NOT released — pending the gates above.
