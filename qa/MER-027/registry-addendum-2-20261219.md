# Registry addendum 2 — 2026-12-19 ~23:10 HST

Supplements the addendum at `5c83049`. New primary-evidence facts only; no
reconciliation repetition (per directive: reconciliation documents are not
commercial advancement).

## 1. Frozen candidate identities (for QA and promotion)

| Workstream | Branch @ frozen SHA | Status |
|---|---|---|
| Mise candidate | `codex/mer-027-mise-v2-premium` @ `1a37629` | FROZEN; independently graded PASS; no further commits on this branch (follow-up work goes elsewhere) |
| Mise controls | `chore/deps-context-guard-20261219` @ `c306881` (+ Control 5 commit) | Shipped; PR reserved |
| Sofrito financial integrity | `codex/mer-001-historical-reconciliation` @ `e516e90` | FROZEN for independent grading of the exact bytes; tip-verify at promotion (owner session active — re-grade if the tip moved) |
| II candidate | `codex/mer-043-qa-evidence` @ `278c2c93` | FROZEN for QA; tip-verify at promotion (session pushed again after `7199765`) |

## 2. Executor ownership picture (observed 22:57 HST)

- **mise:** this session active. The older coordinator session (shell dir
  `45c3c4c3…`) performed the mer-027 branch operations 11:02–11:13 and drove
  the Sofrito clone work 21:18–21:22; no shell activity since 21:22.
- **Sofrito clone** (`Micro-SaaS\Sofrito-Studio`): de facto MER-001 actor =
  the older coordinator session (branches `mer-001-verify` @ `e516e90`,
  `mer-001-history-qa-verify` @ `e7e063f`; cherry-picks `06d40f3`/`0c8aed9`;
  pushed to the candidate branch). The dedicated Sofrito session
  (`ses_d6db64877…`) shows **no shell activity** as of 22:57 — idle/not
  started; a stand-down/hold prompt was sent to prevent a duplicate writer.
  Real `SofritoStudio` workspace worktrees (`mer001-historical`,
  `mer002-intake`, both at `2c7e714`, clean) untouched since 05:50/06:17.
- **II clone:** dedicated II session (shell dir `96375e67…`) ACTIVE
  (21:14–22:41; pushed `7199765` then `278c2c93`; live-form investigation
  ongoing).
- **Recommendation (founder/Astro):** confirm one accountable owner per
  mutable worktree. The de facto Sofrito owner is currently the coordinator
  session — either ratify it and release the dedicated session, or consolidate
  into the dedicated session with a verified handoff. No processes terminated;
  no work overwritten; no conflicting operations initiated.

## 3. II deployment-identifier verification (directive section 5 evidence)

- `acf16f17` and `692d9cc3` are **not git objects** in any of the three
  current repositories (`git cat-file -t` in the II clone, the Sofrito clone,
  and the real SofritoStudio workspace — all "Not a valid object name").
- Consistent with the recovered guidance (entry 4 §5): most likely
  **deployment identifiers** (Cloudflare Pages/Workers), not git commits.
- Caveat: they could be commits in a historical/archived II repository (the
  current II history starts at the "Seed"/"Initial commit" rebuild). The
  definitive determination is the II session's Cloudflare Pages deployment-
  records investigation.
- Queued guidance delivered to the II session. Deployment hold preserved.

## 4. Premium V2 commission search — final local conclusion

- `feature/phase-2-premium-storefront` (local branch, real SofritoStudio
  workspace): exists with **zero commits/diff vs main** — an empty
  aspirational branch; no commission content.
- `co.anomaly.opencode` (AppData\Local): OpenCode browser engine/profile
  only — no session transcripts.
- The 48-entry OpenCode prompt history: fully mapped; no dedicated commission
  document among the entries.
- **Conclusion (final, evidence-backed):** the formal per-department Premium V2
  commission, if it exists, resides on the Astro/ChatGPT side. The evidence
  branch is the verified delivery channel; accessibility re-verified at each
  filing (ls-remote + ls-tree). Owner action remains one line: export the
  commission from Astro or direct Astro to read this branch.

## 5. Classification deltas

- **Sofrito MER-001:** implementation in progress (owner session); frozen
  identity `e516e90` for grading; independent grading REQUIRED against the
  exact financial-integrity candidate (priorities: collection restoration,
  billing correctness, revenue readiness). No duplicate assignments issued.
- **II MER-043:** implementation + independent evidence in progress (owner
  session active; tip `278c2c93`); provenance investigation ongoing; hold
  preserved.
- **Mise:** unchanged (candidate frozen + graded; controls shipped; decision
  package filed — see `release-decision-package-20261219.md`).
- **Premium V2:** benchmark-preparation first installment filed
  (`premium-v2-benchmark-preparation-20261219.md`); formal commission remains
  an owner/Astro dependency; no stall of preparation work.
