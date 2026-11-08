#!/usr/bin/env bash
# scripts/smoke.sh — production smoke check (called by deploy.yml Lane B/C).
#
# Hard gates, in order: the front door answers 200; the guest project
# page answers 200 AND renders the cookieless intake drop zone AND
# carries no project-data markers; /login answers 200. Every check is
# an explicit failure branch — no `grep && echo` assertions (the old
# inline form's drop-zone line could not fail the step under set -e;
# audit fix 2026-11-04). All network calls are timeout-bounded.
# Exercised against local fixtures by tests/smoke.test.mjs.
#
# Usage: bash scripts/smoke.sh <base-url>
# Optional env: CF_TOKEN + CF_ACCOUNT enable a diagnostic tail
# (deployments read) that never fails the check.
set -euo pipefail

BASE="${1:?usage: smoke.sh <base-url>}"
PROJECT_PATH="/project/4df2f7eb-e958-4114-bf5e-6ad6544a24ae"

fail() {
	echo "SMOKE FAIL: $1" >&2
	exit 1
}

code=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' "$BASE/") || fail "front door unreachable"
echo "$BASE/ -> $code"
[ "$code" = "200" ] || fail "front door returned HTTP $code"

resp=$(curl -sS --max-time 20 -w $'\n%{http_code}' "$BASE$PROJECT_PATH") || fail "guest project page unreachable"
code="${resp##*$'\n'}"
body="${resp%$'\n'*}"
echo "guest project page -> $code"
[ "$code" = "200" ] || fail "guest project page returned HTTP $code"
if ! grep -q 'intake-zone' <<<"$body"; then
	fail "guest drop zone (intake-zone) missing from the cookieless project view"
fi
echo "drop zone renders cookieless"
if grep -qi 'amount_paid\|invoice_number\|file_name' <<<"$body"; then
	fail "project data leaked into the guest view"
fi

code=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' "$BASE/login") || fail "login page unreachable"
echo "login -> $code"
[ "$code" = "200" ] || fail "login returned HTTP $code"

# Diagnostic only — must never fail the step (the 2026-10-31 lesson:
# a diagnostic read false-reddened a Lane B run after every substantive
# check had passed). Capture the full read into a variable, print its
# head, and swallow every failure.
if [ -n "${CF_TOKEN:-}" ] && [ -n "${CF_ACCOUNT:-}" ]; then
	deployments=$(curl -sS --max-time 20 -H "Authorization: Bearer $CF_TOKEN" \
		"https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT/workers/scripts/mise-portal/deployments" || true)
	echo "${deployments:0:600}"
	echo
fi

echo "smoke OK"
