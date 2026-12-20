> **Filing note (2026-12-19, developer session):** Filed by the OpenCode
> Desktop session under the founder directive to "arrange independent QA of
> the integrated +server.js bytes." Grader: fresh-context subagent, frozen
> brief, isolated worktree; no access to the developer's reasoning. One
> correction at filing: the candidate's full SHA on the Candidate line was
> mistyped by the grader (48 chars) and is restored here to the verified
> `1a376294c2daf30275e139dd2a53c84092c42327`; the short form `1a37629`
> used throughout the verdict was correct. No other changes. Classification:
> independently verified (developer-arranged fresh-context pass) — not
> founder-executed independent QA; production verification N/A.

# MER-027 Independent Grade — Stripe webhook handler

**Grader:** independent session, no part in writing the candidate.
**Date:** 2026-12-19
**Repository:** C:\Users\josho\Micro-SaaS\mise
**Candidate:** commit `1a376294c2daf30275e139dd2a53c84092c42327` (branch `codex/mer-027-mise-v2-premium`), graded in an isolated detached worktree at `C:\Users\josho\AppData\Local\Temp\opencode\mise-qa-grade`. Main working tree and its node_modules untouched (tracked files clean; HEAD unchanged).
**Node used:** v26.15.0 (QA evidence was produced on 24.22.3 — see limitations).

## VERDICT: PASS (4/4 requirements PASS; 6/6 hash pins match; 45/45 baseline + 12/12 probes)

---

## A. Hash verification (SHA-256, worktree at 1a37629)

| File | Result |
|---|---|
| src/routes/api/webhooks/stripe/+server.js | **MATCH** B9DB0A6C8D8171B97C85F6AF422126A70EEFEFD17F057D3FC6F170E7D9D1E289 |
| src/lib/entitlement.js | **MATCH** 1772C5EECAC5C5833D6504C29F33B5ED1658D2DC59D0313C902737844502068E |
| tests/cancellation-journey.test.mjs | **MATCH** 6777CE26A188B1FEEBD256F896251BB8510B835F396F8A529D6BDF2955201D1E |
| tests/entitlement-correction.test.mjs | **MATCH** 97FEE4E0BE93707F2D89DABCD5CF5858B404546EA97A72AA372C23DE0062900F |
| tests/stripe-webhook-shapes.test.mjs | **MATCH** CCBE40AAE3409922ABBE0E6D347D3805736226033E73C95DF1187C6B488B8E79 |
| migrations/065_users_cancellation_guard.sql | **MATCH** 6B9D020243655851B536BD8EA8646B0FFA2D5ED822B394C2D249D3E9AF48FE1B |

All six developer-claimed pins match (case-insensitive).

**Provenance note:** the QA-evidence docs pin `+server.js` at `03b40c75…`, which is the file at commit `e21953b` ("Guard subscription ownership and cancellation ordering…"). The candidate's `B9DB0A6C…` equals the file at `7b32405`, the last commit touching it. `git diff e21953b 7b32405 -- src/routes/api/webhooks/stripe/+server.js` shows the ONLY change is an added JSDoc block over `readCancellationState` (+4 comment lines, no logic). The candidate's webhook logic is therefore byte-equivalent (modulo comments) to the revision QA independently verified.

## B. Frozen QA criteria (origin/codex/mer-021-qa-evidence)

- `qa/MER-021/review/mise-final-qa.md` — PASS for ordering/ownership fixes; carries the late-write HOLD (grace-clock init matched customer + past_due + null-clock alone).
- `qa/MER-021/review/mise-clock-qa.md` — **supersedes** the late-write HOLD: "This supersedes the specific late-write hold on the prior source." Reports 45/45 supplied checks and prescribes the 8 owner-QA + 4 clock-QA probes for 12/12.

Prescribed requirements extracted:
1. Late-write grace-clock init in `customer.subscription.updated` requires observed user ID + just-synced subscription ID + null cancellation stamp (plus past_due status and null-clock predicates).
2. Optimistic-concurrency sync write conditioned on guard-read facts (`canceled_at`, `stripe_subscription_id`); superseded events dropped without writing.
3. Ownership/ordering guards: stale pre-cancellation events ignored; owner replacement cannot be clobbered.
4. ENG-12 idempotency: whichever of subscription.updated / invoice.payment_failed arrives second finds the clock set and leaves it alone.

## C. Static grade (candidate `src/routes/api/webhooks/stripe/+server.js`, 1049 lines, read in full)

### Requirement 1 — late-write grace-clock init: **PASS**
Lines 890–905 (`customer.subscription.updated`, `subscription.status === 'past_due'`):
- L897 `.eq('id', cancelState.id)` — observed user ID ✓
- L898 `.eq('stripe_subscription_id', subscription.id)` — just-synced subscription ID ✓ (sync write L829 sets `updates.stripe_subscription_id = subscription.id ?? null`, so this keys on the identity this very event just wrote)
- L899 `.is('canceled_at', null)` — null cancellation stamp ✓
- L900 `.eq('subscription_status', 'past_due')` ✓
- L901 `.is('subscription_past_due_since', null)` — null-clock, never resets ✓
- L896 `.eq('stripe_customer_id', customerId)` ✓
No bypass: the init is the only clock writer in this branch; every predicate must match or zero rows update.

### Requirement 2 — optimistic-concurrency sync write: **PASS**
Lines 851–882: sync write conditioned on the guard-read facts exactly —
- L863–865 `canceled_at`: `.eq` to the read value when stamped, `.is(null)` when not;
- L866 `.eq('id', cancelState.id)`;
- L867–870 `stripe_subscription_id`: `.eq` to the value read, `.is(null)` when null;
- L876–882 zero matched rows with a guard read present → logged "sync superseded … dropping this event without writing", `break` with 200 — **dropped without writing** ✓.
Same pattern verified elsewhere: deletion write L996–1015 (fail-hard 500 on supersession, L1013–1014 — matches final-QA's "deletion that lost its matching owner returned 500 as expected"); payment_failed stamp clear L456–467 (`eq('canceled_at', cancelState.canceled_at)`, throws on zero rows L465–467); payment_failed flip L486–495 (`sameSubscription` + `.is('canceled_at', null)` + `.neq('subscription_status','past_due')`); payment_succeeded flip L664–670 (`sameSubscription` + `.is('canceled_at', null)` + `.eq('subscription_status','past_due')`). `sameSubscription` (L154–159) keys every invoice-branch write on the guard-read row id and subscription identity, with `.is(…, null)` for the legacy-null case (never a wildcard).

### Requirement 3 — ownership/ordering guards: **PASS**
- `cancellationDecision` L110–149 encodes all stale rules: canceled + identity-less event → stale (L119, GPT-4 fail-closed); canceled + different-subscription sync at ANY age → stale (L130, GPT2-9); canceled + same-subscription event at/before cancellation → stale (L137, F-1/F-2); live row + recorded subscription + different-subscription sync → stale (L145–147, GPT-2). Resubscribe is checkout-only (L121–131) and enforced at the checkout boundary (L335–348).
- Stale → `break` before ANY write in all four sync branches: payment_failed L426–432, payment_succeeded L657–663, subscription.updated L818–824, deleted authority checks L947–966 (superseded-sub deletion ignored L950–956; stamp never moves backward L957–966).
- Guard reads fail CLOSED (L88–99: throw → 500 → Stripe retries; GPT-5).
- Owner replacement cannot be clobbered: every users write is keyed on the guard-read row id (+ subscription identity) — `sameSubscription` L154–159, syncWrite L866, deletionWrite L1000, bound-grant guard in entitlement.js L100–116 (conditional update + `written?.length !== 1` throw).

### Requirement 4 — ENG-12 idempotency: **PASS**
- subscription.updated clock init L901 `.is('subscription_past_due_since', null)` — if invoice.payment_failed already stamped the clock, zero rows match, clock untouched.
- invoice.payment_failed flip L494 `.neq('subscription_status', 'past_due')` — if subscription.updated already flipped, flip is a no-op; its clock init L510–519 requires `.is('subscription_past_due_since', null)` — if subscription.updated already stamped the clock, zero rows match, clock untouched.
- Notice is send-once per episode via claim key `pastdue-notice:${customerId}:${clock}` (L546–557); a new episode stamps a new timestamp → new claim.
- Dynamically confirmed by tests/stripe-grace-and-idempotency.test.mjs (the PR #215 ENG-12 suite, present in the candidate) and the appended clock-QA probes.

### Integration with main's recent webhook corrections (PR #215–#218)
All four commits are ancestors of 1a37629 (`git merge-base --is-ancestor` verified):
- PR #215 ENG-12 grace-race (`2348d00`): touched this webhook file; its clock-init mechanism is the basis of requirement 4 and was strengthened by `e21953b` into the full predicate set above. **No contradiction — complementary.**
- PR #216 A01 support-view refusal (`a6b168a`): touches only `src/routes/api/invoices/[id]/checkout/+server.js` — a different route, no shared code path with this handler. **No contradiction.**
- PR #217 A02 fail-closed support block (`6fbd5d6`): touches only `src/hooks.server.js`. **No contradiction.**
- PR #218 B7 release-failure banner (`6d209c4`): touches only vault page files. **No contradiction.**

### Observations (not failures)
- Degenerate payload: a `customer.subscription.updated` with no `subscription.id` on a NON-canceled row with a recorded subscription would pass the decision (L145 requires truthy `eventSubId` to go stale), the sync write would null out `stripe_subscription_id` (L829), and the clock init's `.eq('stripe_subscription_id', subscription.id)` would then filter on null. Stripe never emits identity-less subscription events, and the QA-prescribed predicates are all present; noted only for completeness.
- The clock-init legs do not fail on zero matched rows (no `.select()` row check); a concurrent change between sync write and init simply leaves the clock for the other branch / notice path to resolve. Consistent with the "whichever arrives second finds it set" contract.

## D. Dynamic grade (worktree, Node v26.15.0)

Command: `node --test --import ./tests/helpers/register-alias.mjs tests/cancellation-journey.test.mjs tests/entitlement-correction.test.mjs tests/stripe-webhook-shapes.test.mjs`

- **Baseline: 45 tests, 45 pass, 0 fail** (expected 45 — actual 45 ✓). 6 suites, ~604 ms.
- Appended the owner-QA and clock-QA probe loops verbatim from `mise-clock-qa.md` to the **worktree's** `tests/cancellation-journey.test.mjs` (main tree untouched).
- `node --test --import ./tests/helpers/register-alias.mjs --test-name-pattern='owner QA|clock QA' tests/cancellation-journey.test.mjs` → **12 tests, 12 pass, 0 fail** (expected 12 — actual 12 ✓):
  - owner QA failed/succeeded/updated/deleted × absent=false/true: 8/8 pass. `deleted absent=false` returns 500 exactly as the probe prescribes (superseded cancellation write fails hard); all others 200; `a.tables.users` deep-equals `[replacement]` in all 8 (owner replacement never clobbered); zero cancel emails; zero dunning rows.
  - clock QA id / canceled_at / stripe_subscription_id / none: 4/4 pass. Mutating the row's id, canceled_at, or stripe_subscription_id before the late-write leaves the clock null; unmodified, the clock initializes to the event's own timestamp `iso(now-86400)`.
- Full augmented suite re-run: **57/57 pass** (45 + 12), no regressions.
- Supplementary (same rig): `tests/stripe-grace-and-idempotency.test.mjs` + `tests/webhook-guard-census.test.mjs` → **16/16 pass**, including "every users-state-writing branch passes the cancellation guard" census.

Console errors visible during probe runs are the guards' own fail-closed/fail-hard logging on the intentionally-500 `deleted absent=false` path — asserted behavior, not harness breakage.

## E. Per-requirement summary

| # | Requirement | Grade | Key evidence |
|---|---|---|---|
| 1 | Late-write clock init predicates (user ID, synced sub ID, null stamp, past_due, null clock) | **PASS** | +server.js L890–905; clock QA 4/4 |
| 2 | Optimistic-concurrency sync write; superseded dropped without writing | **PASS** | +server.js L851–882 (drop+break L876–882), L996–1015, L456–467; owner QA 8/8; GPT2-7 case |
| 3 | Stale pre-cancellation ignored; owner replacement not clobbered | **PASS** | L110–149, L426–432, L657–663, L818–824, L947–966, L88–99; owner QA 8/8; suite cases 2a–2c, GPT-1…GPT-6, GPT2-6/7/9, F-3 |
| 4 | ENG-12: second event finds clock set, leaves it alone | **PASS** | L901, L494, L510–519, L546–557; stripe-grace-and-idempotency suite (16/16 incl. census); clock QA none |

**Overall: PASS.** No requirement failed; nothing softened.

## Limitations

- **Synthetic events and simulated persistence only.** The rig uses an in-memory PostgREST fake, fake email/stripeMode modules, and the real Stripe SDK for signature verification with a fake test key. No production contact of any kind; zero network, zero billable calls.
- **Node version difference:** graded on v26.15.0; the frozen QA evidence was produced on 24.22.3. All 45+12 checks pass on both (the QA run on 24.x, this run on 26.x); no version-specific behavior observed.
- **Real-database semantics not covered:** PostgREST filter behavior (`.eq`/`.is` against real columns), migration 065 compatibility on existing rows, and real side effects (mail, retries) belong to MER-024 isolated staging per the QA docs; not validated here.
- **Hash provenance:** the QA-evidence pins reference the pre-JSDoc revision `03b40c75…` (`e21953b`); the candidate `B9DB0A6C…` differs only by comment lines (verified by diff). Logic-level QA findings transfer; strictly, the pinned hashes are of the earlier revision.
- The grader's worktree (`C:\Users\josho\AppData\Local\Temp\opencode\mise-qa-grade`) retains the appended probe file (per instructions, intentionally not removed; requesting session cleans up). Main tree verified unmodified.
- Unknown-customer acknowledgement and conflicting active-checkout reconciliation remain operational considerations carried over from the QA docs; real authorization/deployment decisions are out of scope for this grade.
