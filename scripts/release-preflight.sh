#!/usr/bin/env bash
# scripts/release-preflight.sh — target compatibility gate for the
# deploy lane (called by deploy.yml's resolve-ref job, which the test,
# migrate, and deploy jobs all need — so a rejection here lands BEFORE
# any migration or deployment can run).
#
# The active workflow's verification machinery executes FROM the
# selected target's own checkout: scripts/smoke.sh runs after the
# deploy, and scripts/npm-audit-status.mjs runs inside the reusable
# CI security job. A target that predates those helpers cannot be
# verified by this workflow. The first revision of this patch merely
# documented that such a target would deploy and then fail its smoke
# step; the review (2026-11-04) rejected that sequence — a gate that
# discovers incompatibility only after the production mutation is not
# a gate. So the target is rejected here, up front, with the missing
# helpers named. Never "fix" a missing helper by skipping the check:
# an unverifiable target is an unsupported target.
#
# Usage: bash scripts/release-preflight.sh <path-list-file>
#   <path-list-file> lists the target tree's paths, one per line (the
#   workflow produces it from the git trees API for the resolved SHA).
# Exercised against fixture lists by tests/release-preflight.test.mjs.
set -euo pipefail

LIST="${1:?usage: release-preflight.sh <path-list-file>}"
[ -f "$LIST" ] || { echo "PREFLIGHT FAIL: path list '$LIST' not found" >&2; exit 1; }

missing=()
for required in scripts/smoke.sh scripts/npm-audit-status.mjs; do
	# -F: the required path is a LITERAL string, not a pattern — with a
	# plain regex grep the dots in ".sh"/".mjs" act as wildcards and a
	# lookalike path (scripts/smokeXsh) would satisfy the check without
	# the exact helper existing (review round 3, 2026-11-04).
	grep -Fxq -- "$required" "$LIST" || missing+=("$required")
done

if [ "${#missing[@]}" -gt 0 ]; then
	echo "PREFLIGHT FAIL: the selected target does not contain the verification helpers this workflow requires: ${missing[*]}" >&2
	echo "Targets predating those helpers cannot be deployed by this workflow. No migration or deployment has run." >&2
	exit 1
fi

echo "preflight OK: the selected target carries the required verification helpers"
