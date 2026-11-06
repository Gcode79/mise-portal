# Vendored SAST rules snapshot

`p-default.snapshot.yaml` is the rule content both SAST jobs in
`.github/workflows/security.yml` run (Semgrep CE and the Opengrep
trial). It replaces the floating `--config p/default`: a scan's
rules no longer change between runs, and both engines run
IDENTICAL rule content, so their reports can be compared
like-for-like inside the same scope (both diff-aware on pull
requests, both full-tree on push/schedule).

## Provenance

- Source: the Semgrep registry's resolved **p/default** pack
  document, fetched from `https://semgrep.dev/c/p/default` on
  **2026-11-06**. The underlying rules live in
  `github.com/semgrep/semgrep-rules`.
- SHA-256 of the file as vendored:
  `6753d7d49c4feb80cc000c25992d6fd3e66a77d7939cff58434831374a7ebb1c`
- On this repository's tree at snapshot time, 264 of the pack's
  rules applied (the pack covers many languages; the rest simply
  match nothing here).

## License

The rules are under the **Semgrep Rules License v1.0**
(https://semgrep.dev/legal/rules-license) — the license is also
recorded in every rule's own `metadata.license` field inside the
snapshot file. The snapshot is vendored for this repository's own
CI use.

## Refresh procedure (a reviewed change, never automatic)

1. Re-fetch the document from the source above; compute its
   SHA-256.
2. Diff the rule IDs against the vendored copy; run both engines
   locally against the new file on the current tree and compare
   findings with the previous snapshot's baseline.
3. Land the replacement + the new hash in this README through a
   pull request, with the findings delta stated in the PR.

## Caveat

Identical rule content does not make the two engines identical:
they select targets and interpret some rules differently (in the
controlled 2026-11-06 comparison they scanned 357 vs 389 files
and still produced the same 31 findings on this tree — an
observation about this tree, not a guarantee). Cross-engine
comparisons are valid only inside the same scope, with this
snapshot, on the same commit.

## Why the snapshot is vendored (and not fetched per run)

A fetch-and-hash-verify variant was built first and reversed on
evidence the same day (2026-11-06): the registry's resolved-pack
endpoint serves a different document to different clients — the
CI runners received bytes hashing
`06297941050509770900ab21efa009941e11e63207f095979884a9a47fe69d81`
while a local fetch minutes apart hashed to the pinned value
above. A hash pinned from one client therefore does not pin what
another client would scan; the vendored bytes are the only pin
that binds every runner to identical rule content.

## Secret-scan note

The corpus embeds two public documentation examples that the
repository's blocking secret scan flags: Slack's all-zeros
placeholder webhook URL (inside the rule that detects real
webhook URLs) and the text `-----BEGIN PGP PRIVATE KEY BLOCK-----`
(inside the rule that detects private keys — a description of a
key, not a key). Measured with the repository's pinned scanner
(gitleaks 8.30.1, default ruleset): exactly 2 findings in the
whole document. The exception for them is a single dated,
regex-only entry in `.gitleaks.toml`, matching those exact
example strings — the form that file's own discipline prescribes.
On any snapshot refresh, re-run that measurement before updating
the exception.
