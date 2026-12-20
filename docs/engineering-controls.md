# Engineering controls — dependency & build safety

Established 2026-12-19 after the dependency incidents in the mise working
trees: a mistargeted `npm ci` (the intended working directory was not passed,
so npm ran against the main tree) partially deleted `node_modules` — twice —
and repair was blocked by orphaned vite dev servers holding locks on the
rolldown native binding and `.svelte-kit`. Full incident and repair record:
`qa/MER-027/verification-20261219.md` on branch `codex/mer-021-qa-evidence`.

These controls are proportionate: identity validation, a validation wrapper,
documented procedure, and a verified bypass matrix — not infrastructure.

## Control 1 — explicit working directory + repo identity validation

Before any dependency installation, build operation, or filesystem mutation:

1. **Pass an explicit working directory.** Never rely on a session/tool
   default. In the incident session the tool `workdir` parameter silently
   failed twice (commands ran against the main tree instead of the intended
   worktree), which caused incident #2 and a false-negative control test.
   Use `Set-Location <absolute path>` inside the command, or absolute paths
   for every script. The guard's logged `root=`/`cwd=` lines are the
   after-the-fact check: if the logged root does not match the intended
   tree, the operation was mistargeted.
2. **Validate repo identity.** `scripts/verify-repo-context.mjs` resolves the
   nearest `package.json` ancestor (walk-up, like npm), requires the package
   name and git origin to match `scripts/repo-context.json`
   (`packageName`, `githubRepository`), and logs root, cwd, and HEAD. Missing
   or unreadable config fails closed — no silent defaults.
3. **Enforcement layers** (all verified in-worktree on 2026-12-19):
   - `scripts/safe-npm.mjs` — validates BEFORE npm starts, then execs npm
     (`node scripts/safe-npm.mjs ci`). A refusal blocks the operation itself.
     It also **refuses `--ignore-scripts`** (the verified hook bypass; see
     the matrix below). This is the primary control for the documented flow.
   - `preinstall` hook — fires on `npm ci` / `npm install` (verified: the
     guard runs before the install proceeds). Catches bare-command runs with
     an identity mismatch.
   - `prebuild` hook — fires on `npm run build` (verified: guard runs, then
     the build proceeds).
   npm 12.0.2 fires `pre*` scripts for both paths (probed directly). An
   earlier conclusion that "hooks do not fire" was a wrong-tree test
   artifact and is retracted.

Honest scope: the guard catches identity mismatches (wrong project, copied
tree, missing repo). It cannot catch "right project, wrong intent" — the
actual incident shape, where `npm ci` ran against the correct repo but the
wrong tree. That case is covered only by discipline rule 1 and by reviewing
the logged `cwd=` line. No in-repo tool substitutes for passing the explicit
directory.

## 2026-12-20 correction to the historical matrix below

The earlier prefix test used an empty destination. A target with a valid
lockfile can still receive an unintended install. Bare preinstall can also
run after npm has begun mutating dependencies. Use the absolute path to
the intended worktree's wrapper from that tree or a subdirectory. The
guard now checks that exact root and GitHub owner/repository, omits URLs
from logs, and checks MISE_EXPECTED_SHA when provided. A relative script
run in the wrong valid tree still cannot detect intent.

The supported wrapper paths are ci, install, run, test and --version.
Use --no-audit, --no-fund, --offline, --prefer-offline, --dry-run,
--foreground-scripts or --silent as needed. Target overrides, abbreviated
flags and arbitrary options are deliberately unsupported. User prefix
environment settings are stripped in the child. Disabled lifecycle hooks
are refused. The two CI installs and verification build pin github.sha.
The separate staging and production workflows retain their existing
checkout and rollback behavior. Rehearse those lanes before adoption.
Run `node --test tests/repo-context.test.mjs tests/ci-security.test.mjs`.

## Historical bypass matrix (completed 2026-12-19, npm 12.0.2, Node 26.15.0, Windows)

Tested in an isolated worktree of this branch; the main tree was never a
test target.

| # | Path | Guard outcome | Severity | Mitigation |
|---|------|---------------|----------|------------|
| 1 | bare `npm ci` / `npm install` | `preinstall` fires; guard runs first | — | Covered by hook |
| 2 | bare `npm run build` | `prebuild` fires; guard runs first | — | Covered by hook |
| 3 | `npm ci/install --ignore-scripts` | **BYPASSED** — hooks skipped; install proceeds | Identity check skipped; scripts-skipped tree (esbuild/workerd incomplete) | `safe-npm` refuses the flag; CI uses bare `npm ci`; residual bare-command gap documented |
| 4 | `npm run build --ignore-scripts` | **BYPASSED** — `prebuild` skipped; build still runs | Guard skipped; artifacts only, no dependency wipe | Documented; low severity |
| 5 | `npm ci --prefix <dir>` | Self-defending: EUSAGE without a lockfile at the target; installs nothing into an empty dir | — | Documented |
| 6 | direct `node node_modules/vite/bin/vite.js build` (or `npx`) | **BYPASSED** — npm not involved; build succeeds | Artifacts only; no dependency wipe | Documented; true prevention requires machine-level shell controls (below) |
| 7 | tool-default working directory (silent failure) | Guard logs `root=`/`cwd=` — mismatch is DETECTABLE but intent is unknowable | The incident shape | Procedure: `Set-Location`/absolute paths + review logged lines |
| 8 | bare npm from an unrelated repo | Operates on THAT repo's own package.json (its own legitimate operation); the mise `safe-npm` refuses from elsewhere | — | Documented |

**Execution-boundary note:** no in-repo mechanism can intercept direct
binary invocation (row 6) or a shell that never calls npm. Prevention at the
true command-execution boundary would require machine-level tooling (e.g. a
PowerShell profile wrapper or an endpoint policy) — a global change that
needs founder authorization. It is recorded here as an option, not
implemented. Until then, rows 3–6 are covered by procedure + severity
analysis (none of the bypass paths can wipe a healthy `node_modules`; only
`npm ci`/`npm install` can, and rows 1/3 cover both spellings).

## Control 2 — isolated worktrees for builds under active development

When a dev server (or any process holding `node_modules` / `.svelte-kit`) is
active in the main tree, run builds and dependency operations in an isolated
worktree instead of stopping the server:

```
git worktree add --detach <C:\Users\josho\AppData\Local\Temp\opencode\mise-build-verify> <candidate-sha>
Set-Location <that directory>
node scripts/safe-npm.mjs ci --no-audit --no-fund
node scripts/safe-npm.mjs run build
git worktree remove --force <that directory>   # from the main repo
```

The worktree has its own `node_modules`, `.svelte-kit` and build output; the
dev server's locks are irrelevant. This pattern was used successfully four
times on 2026-12-19 (build verification, independent QA grading, controls
development, bypass testing). Never run two npm operations against the same
worktree concurrently — a `--prefix` test raced a reinstall and left a
transiently incomplete tree (caught and fixed by re-running `npm ci`).
Clean up worktrees when done.

## Control 3 — process ownership before termination

Never terminate a process without first establishing ownership. Evidence
checklist (all read-only):

1. **Identity**: `Get-CimInstance Win32_Process` — command line, parent
   process, start time. A dev server is tooling; an agent/executor process
   (codex, opencode session, shell running agent commands) is NOT.
2. **Association**: is any active session attached to it? Check agent session
   records and recent git activity (`git reflog`, `.git` file mtimes) before
   assuming a process is orphaned.
3. **Locks**: enumerate loaded native modules per process
   (`Get-Process | ForEach-Object { try { $_.Modules | ... } catch {} }`) to
   find which PIDs hold a binding; confirm each holder against items 1–2.
4. **Activity window**: executor git activity ended hours ago + no agent
   process + process predates the current session ⇒ orphan. Only then is
   termination proportionate, and the evidence goes in the checkpoint record.

Legitimate development and agent processes are never terminated. Prefer
Control 2 (isolation) over termination whenever the goal is a clean build.
Applied on 2026-12-19: five orphaned dev servers (started 12:44/13:31/14:25/
14:58 by earlier sessions, plus one self-restarted server during repair)
were identified by ownership evidence before each termination; no agent or
executor process was touched.

## Control 4 — retain damaged/quarantined directories

A damaged or quarantined dependency directory is retained, not deleted,
until safe cleanup eligibility is established: after a reboot (all handles
released), zero remaining processes referencing the path, and founder
acknowledgement. Current case: `node_modules.broken-20261219/` in the mise
main tree — retained 2026-12-19; cleanup eligibility not yet established.
(Incident #2's damage was overwritten by the subsequent clean reinstall; the
retained directory records incident #1.)

## Control 5 — candidate identity freeze + one owner per mutable worktree

Added 2026-12-19 (founder directive "Commercial Execution, Ownership
Consolidation and Release Readiness" §2). Applies across ventures via the
reuse kit.

1. **Freeze exact candidate identities before QA and promotion.** Record the
   frozen SHA per workstream in the registry (venture evidence branch). QA
   grades the exact frozen bytes; promotion re-verifies the live tip and
   re-grades if the tip moved. No commits land on a graded/frozen candidate —
   compatible concurrent work goes on a separate branch.
2. **One accountable implementation owner per mutable worktree.** Before work
   begins (or before consolidation), establish: session ID, shell-activity
   evidence (`.local/share/opencode/shell/<dir>` mtimes), worktree path,
   branch. Concurrent writers to one worktree are a conflict risk even when
   every push is non-force.
3. **Ownership-picture evidence (read-only):** shell-directory mtimes map
   session activity; `git reflog` + `git ls-remote` establish branch/worktree
   state; `Get-CimInstance Win32_Process` establishes what actually runs.
   Never terminate a process without Control 3 ownership evidence AND a
   verified safe handoff.
4. **Registry location:** frozen identities + the ownership picture live in
   each venture's evidence infrastructure; the central registry (Astro)
   aggregates. Cross-venture: copy this section with the kit.
5. **Observed application (2026-12-19):** the Sofrito MER-001 clone had two
   potential executors (an older coordinator session + the dedicated session);
   the freeze + one-owner rule + a stand-down prompt were applied; no
   processes were terminated; no work overwritten. Frozen identities recorded
   in the mise registry addendum 2.

## Cross-venture adoption (reuse kit)

The control kit is repository-portable. To adopt in another venture repo
(via that repo's own dedicated session — project isolation):

1. Copy `scripts/verify-repo-context.mjs`, `scripts/safe-npm.mjs`,
   `scripts/repo-context.json`, and this document (adapted).
2. Set `repo-context.json` to that repo's `packageName` and the exact
   GitHub owner/repository slug. Fail-closed: a repo without the config refuses
   guarded operations until configured.
3. Wire the `preinstall`/`prebuild` hooks in that repo's `package.json`
   (verify npm fires them there — same npm, same behavior expected).
4. Re-run the verification matrix against that repo's realities: its dev
   servers/long-running processes (Control 3 landscape), its CI scripts
   (use `node scripts/safe-npm.mjs ci` before builds), and its dependency install-script
   needs (the `--ignore-scripts` refusal assumes scripts are required — if a
   repo genuinely needs `--ignore-scripts`, document the exception).
5. Do not modify another repo's governance files from a session scoped to a
   different repo; adoption happens in the owning repo's session.

## Control verification record (2026-12-19)

Executed against branch `chore/deps-context-guard-20261219` in isolated
worktrees; the candidate branch and the running dev server were untouched.
Node v26.15.0, npm 12.0.2, Windows.

| # | Test | Expected | Result |
|---|------|----------|--------|
| 1 | guard from repo root | pass + identity log | OK, exit 0 |
| 2 | guard from subdirectory | pass, resolved root | OK (root=worktree root, cwd=src), exit 0 |
| 3 | guard from fake `{"name":"not-mise"}` dir | refuse (name mismatch) | Refused, exit 1 |
| 4 | guard from non-repo dir (no package.json ancestor) | refuse | Refused, exit 1 |
| 5 | guard from other-project root | refuse | Refused, exit 1 |
| 6 | `safe-npm --version` from repo root | guard + npm run | OK + npm 12.0.2, exit 0 |
| 7 | `safe-npm --version` from other-project dir | refuse, npm not started | Refused, exit 1 |
| 8 | `safe-npm ci` from non-repo dir | refuse BEFORE npm starts | Refused, exit 1 |
| 9 | `safe-npm ci` full install from repo root | pass + install | Guard OK + 125 packages, exit 0 |
| 10 | `preinstall` hook on bare `npm ci` | guard before install | Guard ran, 125 packages, exit 0 |
| 11 | `prebuild` hook on bare `npm run build` | guard before build | Guard ran, built in 1.37s, exit 0 |
| 12 | npm 12 `pre*` lifecycle probe (`prehello`) | fires | Fired + guard ran, exit 0 |
| 13 | `npm ci --ignore-scripts` | hook bypass? | **Bypassed** (no guard) → wrapper now refuses the flag |
| 14 | `npm install --ignore-scripts` | hook bypass? | **Bypassed** → wrapper now refuses the flag |
| 15 | `npm run build --ignore-scripts` | hook bypass? | **Bypassed** (build ran unguarded) → documented, low severity |
| 16 | `npm ci --prefix <empty dir>` | targeting? | Self-defending: EUSAGE, nothing installed |
| 17 | direct `node .../vite.js build` | npm bypass? | **Bypassed**, build succeeded → documented; machine-level option recorded |
| 18 | `safe-npm ci --ignore-scripts` (hardened) | refuse | Refused with explanation, exit 1 |
| 19 | guard with `repo-context.json` missing | fail closed | Refused with adoption guidance, exit 1 |

Wrong-directory execution is prevented at every npm-mediated layer tested;
the residual non-npm bypasses (rows 13–15, 17) are documented with severity
analysis and the wrapper closes the highest-severity combination. Legitimate
work (root, subdirectory, fresh worktree, full ci + build) passes unhindered.
