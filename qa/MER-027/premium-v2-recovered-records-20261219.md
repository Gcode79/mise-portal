# Premium V2 — recovered records (2026-12-19)

**Purpose:** make the existing Premium V2 records accessible to the Mise
commercial execution session through the established collaboration workflow
(this evidence branch, `codex/mer-021-qa-evidence` — existing, authorized,
non-deploying). This is a recovery and consolidation of records that already
exist within the operation; it does not recreate requirements.

## 1. Recovered directive records (primary sources)

Source: the OpenCode Desktop prompt history
(`drafts.sqlite` → `opencode.global.dat:prompt-history`, 48 entries;
retrieved read-only 2026-12-19; temporary copies removed after extraction).
Governing provisions, verbatim:

### 1.1 Commercial-readiness directive (entry 5) — operational scope
> "Mise: Resolve staging access and candidate deployment identification.
> Complete migration 065, P2-2 configuration, bound checkout, cancellation
> and replay verification. Advance Findings 1+3 through existing release
> controls. **Continue compatible Premium V2 improvements without delaying
> critical releases.**"

Governing requirements from the same directive: zero additional expenditure;
preserve existing authorizations, scoped holds and release controls; maintain
independent QA; resolve or isolate conflicts rather than stall unrelated
work; prevent duplicate work and conflicting writers; never equate
implementation with verified effectiveness; prioritize revenue generation,
conversion readiness, premium quality and preventive QA.

### 1.2 Responsibilities charter (entry 7) — benchmark standard
> "**Advanced Premium web design:** professionally benchmarked, distinctive
> and conversion-focused websites."
> "The measure of success is whether it produces better code, more
> sophisticated designs, fewer defects, faster execution and stronger
> conversion-ready commercial websites within our existing resources."
> "No additional instruction changes recommended."

### 1.3 Venture-wide governance (C:\Users\josho\AGENTS.md §5–6)
- §5 Advanced Premium web design: audience/brand/task/commercial objectives
  first; benchmark material visual work against named professional
  references; project design tokens; mobile-first fluid layouts; WCAG 2.2 AA
  target; coherent interaction states; measured LCP/INP/CLS; rendered-view
  inspection before acceptance.
- §6 Commercial readiness: functional journeys, conversion readiness,
  reliable inquiry/checkout flows, truthful positioning, credible trust
  signals, low-friction journeys; conversion readiness kept separate from
  demonstrated acquisition/conversion outcomes.

### 1.4 Commercial copy lane (entry 3 Priority 4; entry 5 "Commercial positioning")
> "Recover, inspect and integrate the existing reviewed Mise and Sofrito
> commercial copy candidates. Verify against current product capabilities,
> prevent regressions and advance through separate release lanes where
> appropriate. Do not delay nonconflicting commercial improvements while
> financial migration or staging work remains gated."

Candidates (both verified — see the addendum): Mise commercial copy `3c01508`
(`codex/mer-100-101-claims`), Sofrito commercial copy `44fa714`
(`codex/mer-101-portfolio`).

## 2. Implementation ownership and current status (verified 2026-12-19)

- Branch: `codex/mer-027-mise-v2-premium` @ `1a37629` (7 commits ahead of
  `main` `6010fb2`): MER-021/022/025 integrated guards (`e21953b`), MER-024
  staging wiring (`7b32405`, `ca0feb6`), hero-vault-demo integration and
  refinements (`2f7dbc2`, `5bf2051`, `ff0e9fa`), env JSDoc (`1a37629`).
- Independent grade: **PASS** — 4/4 requirements, 6/6 hash pins, 45/45
  baseline + 12/12 probes (`independent-grade-20261219.md`).
- Local verification: 1338/1338 tests, svelte-check 0/0, build exit 0
  (`verification-20261219.md`).
- Design surface: the Mise V2 hero integrates the hero-vault-demo (vault
  motion + reduced-motion static states refined in `ff0e9fa`).
- Gates: MER-024 staging activation (reserved); `mer024-reconciled`
  integration sequencing (reserved; merged-byte pins filed in
  `integration-and-staging-prep-20261219.md`); PR/release (reserved).
  Production verification: N/A (unreleased). Demonstrated effectiveness:
  N/A until release + field evidence.

## 3. Verified gap (honest statement)

A dedicated per-department (Engineering / Design / Marketing / QA) Premium V2
commission document with formal acceptance criteria **does not exist on this
machine**. Exhaustive search (2026-12-19): all three repos (working trees +
remote branches), the real `C:\Users\josho\SofritoStudio` workspace
(including `.worktrees` and untracked files), `SofritoStudio-QA-Checkout`,
`_discarded`, `tasks`/`checkpoints` (empty structures), OneDrive Documents
(including "Default Project" — tooling only), Desktop/Downloads
(infrastructure only), the Codex sqlite stores (empty), Copilot chats (empty),
the full 48-entry OpenCode prompt history (mapped; no dedicated commission
document), and home agent directories.

Entry 1 §5 names the coordinating system: "Coordinate through the **existing
Astro registry** and departmental workflows." The Astro registry is **not on
this machine** (searched AppData + home; no astro/anoma store) — it resides on
the ChatGPT/Astro side. The bidirectional collaboration channel (entry 3 P5,
entry 4 §6, entry 5 §4 — "a persistent, versioned execution checkpoint
containing: Registry task identifiers…") was **never materialized** as a
branch in any of the three repos.

Consequence: if formal departmental commissions were issued through the Astro
registry / departmental workflows, they are reachable only from the
Astro/ChatGPT side. Owner action (one line): export or point to the commission
records, or direct Astro to read this evidence branch as the checkpoint store.
Until then, sections 1–2 above are the working recovered-requirements
baseline — sufficient to continue compatible improvements without invention.

## 4. How to use this record

- **Mise commercial execution session:** treat sections 1–2 as the recovered
  commission baseline. Continue compatible improvements on a follow-up branch
  off the candidate — never on the graded candidate bytes — unless the owner
  supplies the formal departmental commission.
- **Astro/ChatGPT session:** this branch is the existing, authorized,
  non-deploying versioned checkpoint store. This record + the registry
  reconciliation (`1b8a885`) + its addendum are the current checkpoint
  contents.
