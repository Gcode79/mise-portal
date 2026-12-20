# Independent review

Both scoped comparisons passed git diff --check. See mise.diff and ii.diff from git diff 28fc7cb 3c0351d and git diff 278c2c93 bc86a25 respectively. Commands and observed status codes appear in probes.log, run from /workspace.

## Mise 3c0351d4cc83ab3a9be2bb8ab49f9029bdbbd685

PASS for local identity validation and CI source review. Exact SHA passed and stale SHA failed. Script binds physical package root, Git root, exact GitHub owner/repository and optional HEAD. Both CI installs and the verification build use the wrapper and github.sha. Check and test remain bare npm commands. Staging and production workflows are unchanged. Existing ../controls-target.log reports 10/10 tests but lacks a commit pin. ../controls-ci.log showed the prior HEAD only when inspected. No claim of completed CI, installation, build or deployment rehearsal. HEAD identity alone does not establish clean files.

## II bc86a25f3820380fe81159deeb12b0af6fd2f348

PASS for offline artifact integrity only. All four manifest entries match. Recovery fixture applies cleanly with exact result. Repository root refused. sha256sum ../ii-keyboard/index.html independently matched the verifier's expected patched bytes. Diff confines changes to QA. The supplied Chromium script covers two width/motion pairs, initial focus, wrap, Escape, retry and receipt. No corresponding browser output found in work/*.log or work/*/*.log at review. Delayed response after Escape or quiz switch is untested by this script. No browser rerun, external activity or release approval. Preserve hold and rollback 692d9cc3.
