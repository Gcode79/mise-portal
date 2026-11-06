# Vendored SAST rules snapshot

This directory records the rule content both SAST jobs in
`.github/workflows/security.yml` run (Semgrep CE and the Opengrep
trial): the **p/default snapshot**. It replaces the floating
`--config p/default`: each job fetches the registry's resolved
pack document and verifies it against the expected SHA-256
committed in the workflow BEFORE scanning, so a scan's rules
never change silently between runs, and both engines run
IDENTICAL rule content — their reports can be compared
like-for-like inside the same scope (both diff-aware on pull
requests, both full-tree on push/schedule).

The snapshot document is deliberately **not** vendored as a repo
file: the rules corpus embeds example secrets in its patterns
and test cases, which the repository's blocking gitleaks gate
flags on sight. Rather than take an allowlist exception against
that gate, the jobs fetch + hash-verify per run — the same
advance-committed-checksum discipline as the workflow's binary
installs. If the upstream pack changes, the hash check fails
the job visibly until a reviewed refresh updates the hash.

## Provenance

- Source: the Semgrep registry's resolved **p/default** pack
  document, fetched from `https://semgrep.dev/c/p/default` on
  **2026-11-06**. The underlying rules live in
  `github.com/semgrep/semgrep-rules`.
- SHA-256 of the document (the expected value committed in the
  workflow's fetch steps):
  `6753d7d49c4feb80cc000c25992d6fd3e66a77d7939cff58434831374a7ebb1c`
- On this repository's tree at snapshot time, 264 of the pack's
  rules applied (the pack covers many languages; the rest simply
  match nothing here).

## License

The rules are under the **Semgrep Rules License v1.0**
(https://semgrep.dev/legal/rules-license) — the license is also
recorded in every rule's own `metadata.license` field inside the
snapshot document. The snapshot is used for this repository's own
CI only.

## Refresh procedure (a reviewed change, never automatic)

1. Re-fetch the document from the source above; compute its
   SHA-256.
2. Diff the rule IDs against the previously pinned document; run
   both engines locally against the new document on the current
   tree and compare findings with the previous baseline.
3. Land the new expected hash (workflow fetch steps + this
   README) through a pull request, with the findings delta
   stated in the PR.

## Caveat

Identical rule content does not make the two engines identical:
they select targets and interpret some rules differently (in the
controlled 2026-11-06 comparison they scanned 357 vs 389 files
and still produced the same 31 findings on this tree — an
observation about this tree, not a guarantee). Cross-engine
comparisons are valid only inside the same scope, with this
snapshot, on the same commit.
