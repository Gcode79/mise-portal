# Registry reconciliation — addendum (2026-12-19, ~23:00 HST)

Supplements `registry-reconciliation-20261219.md` (`1b8a885`). Primary
evidence verified before promoting any reported result, per directive.

## 1. Reported results — verification against primary evidence

Remote tips as of this filing (ls-remote, all three repos):

| Reported result | Ref | Verified remote tip | Status |
|---|---|---|---|
| Mise preventive controls `c306881` | mise `chore/deps-context-guard-20261219` | `c306881fa7ac…` | ✓ matches |
| Mise evidence reconciliation `1b8a885` | mise `codex/mer-021-qa-evidence` | `1b8a8851c8d…` | ✓ matches (this addendum rides on top) |
| Preserved Mise candidate `1a37629` | mise `codex/mer-027-mise-v2-premium` | `1a376294c2d…` | ✓ matches; independently graded PASS |
| II independent verification `7199765` | II `codex/mer-043-qa-evidence` | `7199765a069…` | ✓ matches; session-owned; live-form investigation in progress |
| Sofrito MER-001 candidate `2c7e714` | Sofrito `codex/mer-001-historical-reconciliation` | **`e516e9073e…`** | **SUPERSEDED** — candidate advanced 3 commits under active session ownership (`06d40f3` legacy-hold separation, `0c8aed9` pre-cutover dispute flags, `e516e90` verification record; pushed 21:20–21:22 HST). Verify at promotion time; do not promote `2c7e714`. |

## 2. Findings 1+3 — registry scope (recovered primary evidence)

OpenCode prompt-history entry 4 §4 (ChatGPT-corroboration directive;
retrieved read-only 2026-12-19):

> "Recover the exact acceptance requirements from the Mise QA review directory
> and associated engineering evidence. The relevant registry scope includes
> **MER-021, MER-022, MER-024 and MER-025**, covering subscription ownership,
> cancellation ordering, bound checkout, staging verification and related
> release safeguards. **Preserve MER-023's scoped hold.** Do not treat the
> entire venture as blocked."

- This corroborates the Finding 3 mapping in
  `integration-and-staging-prep-20261219.md` (the bound-writer/entitlement
  finding inside the MER-021/022/025 candidate): the Findings 1+3 registry
  scope is the MER-021/022/024/025 cluster — exactly the integrated-candidate
  workstream. Mapping confidence rises from ~0.9 to ~0.95; it stays short of
  1.0 because the directive author's intended register cannot be confirmed
  without the Astro registry.
- **New preservation constraint: MER-023 scoped hold** — do not touch MER-023;
  the venture is not globally blocked.

## 3. Checkpoint registry candidates (entry 5) — all seven verified

| Checkpoint | SHA | Verified against |
|---|---|---|
| Mise engineering | `e21953b` | candidate base; contains migration 065 + guards (entry 4 corroboration + local history) |
| Mise QA | `dcd616d` | ancestor of `codex/mer-021-qa-evidence` (branch since advanced: `1b8a885` + this filing) |
| Sofrito engineering | `c6f7a82` | = `codex/mer-001-reviewed` tip; contains migrations 0021–0025 (entry 4 corroboration) |
| Sofrito QA | `3c8766f` | commit on `codex/mer-001-qa-evidence` ("File independent verdicts…"; branch tip now `adb0324`) |
| II QA | `4d3fa6a` | commit on `codex/mer-043-qa-evidence` (verified in the local clone) |
| Mise commercial copy | `3c01508` | = `codex/mer-100-101-claims` tip |
| Sofrito commercial copy | `44fa714` | = `codex/mer-101-portfolio` tip |

Newer valid work supersedes where noted (Mise QA, Sofrito QA, and the
Sofrito engineering candidate tip — now `e516e90`).

## 4. Central registry location (recovered)

- Entry 1 §5: "Coordinate through the **existing Astro registry** and
  departmental workflows."
- The Astro registry is **not on this machine** (exhaustive search documented
  in `premium-v2-recovered-records-20261219.md` §3). It resides on the
  ChatGPT/Astro side.
- The versioned-checkpoint collaboration channel (entry 3 P5 / entry 4 §6 /
  entry 5 §4) was never materialized as a branch in any repo. **Interim:**
  this evidence branch is the existing, authorized, non-deploying versioned
  store; every checkpoint is filed here (as since `35d6f77`). Materializing a
  dedicated collaboration channel for Astro/ChatGPT remains a reserved
  infrastructure decision ("Use an existing authorized private resource if it
  is safe and suitable").

## 5. Classification updates (override `1b8a885` where they conflict)

- **Sofrito MER-001:** implementation actively progressing under the dedicated
  session owner (candidate advanced to `e516e90`; verification record
  committed and pushed). Independent QA: in progress. Production: N/A.
- **II MER-043:** independent evidence re-verification pushed (`7199765`;
  17/17 manifest hashes, patch applicability, log consistency). Repo↔live
  drift reconciliation = reserved owner decision. Deployment hold preserved.
- **Mise:** unchanged from `1b8a885` (candidate `1a37629` graded; controls
  `c306881`; reconciliation `1b8a885` + this addendum).
- **Premium V2 commercial:** recovered-records baseline filed
  (`premium-v2-recovered-records-20261219.md`); the formal departmental
  commission = owner/Astro dependency.

## 6. Multi-executor observation (for founder awareness)

Evidence of a long-running session distinct from the dedicated sessions
(shell-output directory `45c3c4c3…`: active 11:02–11:13 HST on mise mer-027
branch operations, and 21:18–21:22 HST driving Sofrito MER-001 work inside
the dedicated session's clone — `mer-001-history-qa-verify` + `mer-001-verify`
branches, cherry-picks of `06d40f3`/`0c8aed9`, commit `e516e90`). The
dedicated Sofrito/II sessions are also active (their own shell directories,
21:14–21:22 HST). No conflict observed to date — all work additive, all
pushes non-force — but ownership consolidation is recommended before the next
promotion wave. This session performed **no** Sofrito/II repository operations.

## 7. Expenditure & handling

Zero authorized expenditure. No secret handling. Retrieved records came from
the founder's own operational stores on this machine, read-only; temporary
copies removed after extraction.
