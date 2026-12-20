# Commercial registry reconciliation — 2026-12-19 (developer session, mise scope)

**Registry note:** the venture-level "commercial readiness registry" was not
found on this machine. Searched: mise repo (working tree + all branches'
tracked files), the Sofrito-Studio clone (ops/, strategy/, growth/, sales/,
research/, all *.md), the impossible-interiors clone (all *.md), and the
workspace `_discarded/` (one stale Oct-5 SQL draft only). Sofrito's
`ops/now.md` is a stale 2026-09-13 snapshot and is not authoritative (per
founder directive). Until the registry's location is identified (owner
dependency), this reconciliation is filed in the existing evidence
infrastructure — this branch.

## Workstream status (classified per founder directive §F)

| Workstream | Implemented | Locally verified | Independently QA'd | Production-verified | Demonstrated effective |
|---|---|---|---|---|---|
| MER-027 candidate @ `1a37629` (unmerged; gates reserved) | ✓ | ✓ 1338/1338, svelte-check 0/0, build exit 0, `_worker.js` emitted | ✓ 4/4 requirements, 6/6 hash pins, 45/45 + 12/12 probes (grade filed `0b9b363`) | N/A (unreleased) | N/A |
| MER-024 staging acceptance | ✓ config-side prep audit | ✓ config coherence verified (test mode, staging Supabase, 3 monthly test prices, annual placeholders inert, inert queue, flag absent from wrangler.toml) | prior MER-024 offline QA: containment/reconciliation only | N/A | N/A — activation RESERVED |
| MER-027 ↔ `mer024-reconciled` integration | ✓ analysis (clean merge, base `ca0feb6`, merged tree `bde6476c`, merged-byte pins filed) | ✓ merge-tree + hash extraction | **REQUIRED for the merged bytes — not yet done** (standing requirement) | N/A | N/A — merge/sequencing RESERVED |
| Finding 3 (bound-writer/entitlement, MER-021/022/025) | ✓ in candidate | ✓ 45/45 + probes | ✓ grade R2/R3 PASS; mapping resolved via primary evidence (confidence ~0.9) | N/A (unreleased) | N/A |
| Finding 1 / ENG-12 (grace-period race) | ✓ merged to main (PR #215, `180e2c4`) | ✓ (candidate suite carries ENG-12 coverage) | ✓ prior QA + grade R4 PASS | **Not verifiable from this environment** (gh unauthenticated; needs GitHub Actions Lane B history) | N/A |
| Preventive controls | ✓ branch `chore/deps-context-guard-20261219` @ `c306881` (3 commits: `97e1a03`, `d2bd109`, `c306881`) | ✓ 19-test verification matrix (identity, wrapper, hooks, 6 bypass paths, hardening) | n/a (tooling, not product bytes) | n/a | **Pending**: CI on a PR (reserved) + incident-free operation |
| Premium V2 — repo-local technical spec | ✓ exhausted against available evidence; candidate feature-complete | ✓ | ✓ | N/A | N/A |
| Premium V2 — commercial (commissions/benchmarks/conversion) | **BLOCKED — owner dependency** (see below) | — | — | — | — |
| Sofrito MER-001 | dedicated session active (`ses_d6db64877ffepcumA7tzGimthi`); branch state recovered: candidate `2c7e714` = main+11, reported checkpoint `e2c7b14` verified ancestor; `ops/now.md` flagged stale | session-owned | session-owned | — | — |
| II MER-043 | dedicated session active (`ses_d6db64120ffexxG3io6GZptABb`); committed + pushed `7199765`: independent re-verification (17/17 manifest hashes, patch applicability incl. CRLF/LF pitfall, log-vs-bytes consistency) + **repo↔live drift finding** (live site diverged; repo is NOT a safe deploy source; reconciliation reserved owner decision) | session ✓ | session ✓ (self-directed) | — | — |

## Premium V2 commercial dependency (directive item 5)

The cross-department Premium V2 commissions, professional benchmark
requirements, and conversion objectives are **not present in any local
repository or workspace directory** (search evidence above). The repo-local
technical specification is exhausted and the candidate is verified — but per
the directive this is explicitly **not** classified as commercial completion.
Continuing compatible authorized improvements requires the commission /
benchmark / conversion records. Owner dependency: identify where they live
(the registry, an external document, or a prior session's records); once
recovered, improvements will be scoped against them on a follow-up branch
off the candidate so the graded candidate can release unimpeded. The
technical release track is unaffected by this dependency.

## Evidence index

- `qa/MER-027/verification-20261219.md` (`35d6f77`, corrected `937804f`) —
  developer verification, resume checkpoint, incident + repair record.
- `qa/MER-027/independent-grade-20261219.md` +
  `qa/MER-027/integration-and-staging-prep-20261219.md` (`0b9b363`) —
  independent grade, integration/staging prep, Finding 3 resolution.
- `chore/deps-context-guard-20261219`: `97e1a03` (controls + 12-test
  matrix), `d2bd109` (19-test bypass matrix, `--ignore-scripts` hardening,
  `repo-context.json` reuse kit), `c306881` (lockfile annotation).
- Prior independent evidence (unchanged): `qa/MER-021/*`, `qa/MER-024/*`.
- II session evidence: `7199765` on `codex/mer-043-qa-evidence` (session-owned).

## Reserved decisions (unchanged; none bypassed)

1. MER-024 staging activation (authorization + isolated access).
2. `mer024-reconciled` ↔ `mer-027` integration merge + sequencing (fresh QA
   of the merged bytes required first — pins filed).
3. PR opening/merging for the candidate and the controls branch.
4. Production-verification of the December main merges (Lane B history;
   requires `gh auth login` by the founder).
5. Commercial registry location + Premium V2 commission records (owner).
6. Machine-level execution-boundary controls for the dependency-incident
   class (direct binary invocation cannot be prevented in-repo; a global
   shell-profile control is an owner option — not implemented).
7. II repo↔live reconciliation (session-escalated, owner).
8. `node_modules.broken-20261219` cleanup eligibility (post-reboot + founder
   acknowledgement).

## Expenditure & provider compliance

Zero authorized expenditure: no billable probes, no new services, no secret
handling; all verification local. Provider use confined to the
harness-configured session model; no routing changes made. Infrastructure /
provider qualification belongs to the separate infrastructure session and
was not assumed or modified here.
