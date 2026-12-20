# Engineering controls — dependency & build safety

Established 2026-12-19 after the dependency incidents in the mise working
trees: a mistargeted `npm ci` (the intended working directory was not passed,
so npm ran against the main tree) partially deleted `node_modules` — twice —
and repair was blocked by orphaned vite dev servers holding locks on the
rolldown native binding and `.svelte-kit`. Full incident and repair record:
`qa/MER-027/verification-20261219.md` on branch `codex/mer-021-qa-evidence`.

These controls are proportionate: identity validation, a validation wrapper,
and procedure — not infrastructure.

## Control 1 — explicit working directory + repo identity validation

Before any dependency installation, build operation, or filesystem mutation:

1. **Pass an explicit working directory.** Never rely on a session/tool
   default. In this session the tool `workdir` parameter silently failed
   twice (commands ran against the main tree instead of the intended
   worktree), which caused incident #2 and a false-negative control test.
   Use `Set-Location <absolute path>` inside the command, or absolute paths
   for every script. The guard's logged `root=`/`cwd=` lines are the
   after-the-fact check.
2. **Validate repo identity.** `scripts/verify-repo-context.mjs` resolves the
   nearest `package.json` ancestor (walk-up, like npm), requires
   `name === "mise"`, and requires the git origin to be a
   `Gcode79/mise-portal` URL. It logs root, cwd, and origin, so every
   guarded run leaves an auditable identity record.
3. **Enforcement layers** (all verified in-worktree on 2026-12-19):
   - `scripts/safe-npm.mjs` — validates BEFORE npm starts, then execs npm
     (`node scripts/safe-npm.mjs ci`). A refusal blocks the operation itself.
     This is the primary control for the documented flow.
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
the logged `cwd=` line. No tool substitutes for passing the explicit
directory.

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
dev server's locks are irrelevant. This pattern was used successfully three
times on 2026-12-19 (build verification, independent QA grading, controls
development). Clean up when done.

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

## Control verification record (2026-12-19)

Executed against branch `chore/deps-context-guard-20261219` (off `main`
6010fb2) in an isolated worktree; the candidate branch and the running dev
server were untouched. Node v26.15.0, npm 12.0.2, Windows.

| # | Test | Expected | Result |
|---|------|----------|--------|
| 1 | guard from repo root | pass + identity log | OK, exit 0 |
| 2 | guard from subdirectory | pass, resolved root | OK (root=worktree root, cwd=src), exit 0 |
| 3 | guard from fake `{"name":"not-mise"}` dir | refuse (name mismatch) | Refused, exit 1 |
| 4 | guard from non-repo dir (no package.json ancestor) | refuse | Refused, exit 1 |
| 5 | guard from Sofrito-Studio root | refuse | Refused, exit 1 |
| 6 | `safe-npm --version` from repo root | guard + npm run | OK + npm 12.0.2, exit 0 |
| 7 | `safe-npm --version` from other-project dir | refuse, npm not started | Refused, exit 1 |
| 8 | `safe-npm ci` from non-repo dir | refuse BEFORE npm starts | Refused, exit 1 |
| 9 | `safe-npm ci` full install from repo root | pass + install | Guard OK + 125 packages, exit 0 |
| 10 | `preinstall` hook on `npm ci` (worktree) | guard before install | Guard ran, 125 packages, exit 0 |
| 11 | `prebuild` hook on `npm run build` (worktree) | guard before build | Guard ran, built in 1.37s, exit 0 |
| 12 | npm 12 `pre*` lifecycle probe (`prehello`) | fires | Fired + guard ran, exit 0 |

Wrong-directory execution is prevented at every layer tested; legitimate
work (root, subdirectory, fresh worktree, full ci + build) passes unhindered.
