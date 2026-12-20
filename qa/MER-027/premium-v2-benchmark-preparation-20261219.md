# Premium V2 — benchmarking & conversion preparation (first installment) — 2026-12-19

Per founder directive section 6: continue compatible authorized preparation —
professional benchmarking, conversion assessment, positioning research, design
preparation — without the formal commission records and WITHOUT touching the
graded candidate (`1a37629` frozen; no code changes; critical release priority
preserved).

## 1. Named professional references (benchmark targets)

Mise's audience: independent agencies/freelancers managing client projects,
vaults, contracts and invoices. Benchmark references (AGENTS.md §5 standard —
named, relevant, professional):

| Reference | What it sets the standard for |
|---|---|
| Stripe Dashboard | Financial-data clarity, density done right, trust signals |
| Linear | Motion discipline, keyboard-first UX, typographic precision |
| Vercel | Status/deployment communication, confident minimalism |
| Framer / Webflow | Studio-side portfolio & vault presentation standards |

Method per reference: capture hero composition, hierarchy, type scale,
spacing rhythm, motion (+ reduced-motion compliance), state design
(hover/focus/empty/error/loading), a11y patterns; compare against the Mise V2
candidate hero + landing (local dev server = candidate code; production =
pre-candidate).

## 2. Current-state comparative assessment (code-level, 2026-12-19)

- The Mise V2 hero integrates hero-vault-demo (`2f7dbc2`): vault-loop
  composition as the hero face; `vault-glow` seam-warm motion (12s cinematic
  ease); reduced-motion static states (`ff0e9fa`: glow opacity 0, card static,
  animations none) — compliant with AGENTS.md §5 reduced-motion requirements.
- Strengths carried from QA'd state: reduced-motion fallbacks; class-binding
  fix (`5bf2051`); landing funnel continuity (single-narrative funnel,
  founding CTA lineage).
- Open items carried from the task ledger (standing open QA): hero at 1720px,
  vault MP4 decode on Safari/iOS, waitlist submission, SEO indexing.
- Gaps vs references (initial, honest):
  (a) no captured rendered comparison yet — next installment captures
  side-by-side renders at 390/768/1440/1720;
  (b) type-scale/spacing audit vs Linear/Stripe standards not yet performed;
  (c) CWV (LCP/INP/CLS) measurement on the candidate build not yet performed
  (lab proxies first; field data later).

## 3. Conversion assessment framework (journey + friction evidence)

Journey: visitor → landing funnel → trial signup (no-card trial lineage) →
project intake → vault/contract/invoice activation → paid signup/checkout.

Friction evidence already in the repository (fixed unless noted):
- A01 support-view checkout refusal (fixed, PR #216)
- A02 fail-closed support block (fixed, PR #217)
- B7 release-failure banner (fixed, PR #218)
- ENG-12 grace-period race (fixed, PR #215)
- Paid-signup containment (Executive Ruling 2026-12-03, PR #224)
- Signup code-card copy fix (fixed)
- Pay Now end-to-end (STANDING OPEN QA)
- Waitlist submission (STANDING OPEN QA)

Next step: map each journey step to its current state; measure where MER-024
staging evidence becomes available (the runbook's synthetic journeys align
1:1 with the activation/checkout steps). Conversion objectives stay
qualitative until field data exists — no fabricated metrics (AGENTS.md §6).

## 4. Positioning research notes (existing records only)

- Landing positioning: independent agencies/freelancers; concrete trust claims
  (row-level security over "bank-grade"); pricing Solo $29 / Studio $49 /
  White-Label $99 (SETUP-NOTES; live plan state governed by the PLANS catalog
  + claims register — M1 lifetime-claim removal lineage).
- Commercial copy lane: reviewed copy corrections `3c01508` (mise) /
  `44fa714` (sofrito) — preserve and integrate per entry 3 P4; prevent
  regressions across subsequent candidates.
- No new positioning claims invented; every claim must verify against actual
  product capabilities and deployed surfaces (entry 5).

## 5. Design preparation (candidate untouched)

- Any follow-up work lands on a branch OFF `1a37629` (e.g.
  `feat/premium-v2-phase2`) once scoped — the graded candidate stays frozen.
- Deliverable standards required by the directive: viewable deliverables
  (captures/renders), named professional references (§1), comparative evidence
  (§2 method), independent QA (the 2026-12-19 grading brief template is
  reusable).
- Next-installment proposal (zero-cost: local + public GETs only):
  1. Side-by-side rendered captures (390/768/1440/1720): candidate vs
     production vs 2–3 named references.
  2. Type/spacing/motion audit table vs Linear/Stripe standards.
  3. CWV measurement on the candidate build (lab proxies; field later).
  4. Conversion friction map v1 (journey steps × current state × evidence).

## 6. Preservation

- Graded candidate `1a37629`: unchanged, frozen.
- Critical technical release priority: unchanged — the release decision
  package governs.
- Zero expenditure; no production contact beyond public-site reads already
  performed; no candidate-byte changes.
