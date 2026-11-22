#!/usr/bin/env bash
# repro-diagnose.sh — DIAGNOSTIC ONLY. Reproduces the attempt-3 AUTH
# failure environment and bisects it with otp-probe.mjs.
#
# It never runs Phase G: run.sh is stopped after Phase F via
# VERIFY_STOP_AFTER=f, so no V1–V4 assertion executes, results.json
# is never produced, and no verification verdict is claimed. Probe
# output goes to the job log only — never into the sanitized
# artifact — and contains counts, booleans, and message IDs only
# (otp-probe.mjs prints nothing else by design).
#
# Used only by .github/workflows/repro-attempt3-auth.yml on the
# scratch branch repro/attempt3-auth. The verify workflow never
# calls this script. Teardown is the workflow's cleanup step.
set -uo pipefail

export VERIFY_STOP_AFTER=f
bash verification/run.sh
RUN_EXIT=$?
echo "run.sh (phases A0–F, diagnostic stop) exit: $RUN_EXIT"
[ "$RUN_EXIT" = "0" ] || exit "$RUN_EXIT"

# run.sh's exports died with its shell; re-derive the stack's public
# values from the still-running stack. The app and stack survive
# run.sh's exit (app under setsid, stack in containers, sink under
# sudo) until the workflow's cleanup step tears them down.
STACK_ENV="$(cd .verify-tmp/stack && supabase status -o env)"
getenv2() { printf '%s\n' "$STACK_ENV" | grep -E "^$1=" | head -1 | cut -d= -f2- | tr -d '"'; }
export SUPABASE_URL="$(getenv2 API_URL)"
export PUBLIC_SUPABASE_ANON_KEY="$(getenv2 ANON_KEY)"
export APP_URL="http://127.0.0.1:5173"
export MAILPIT_URL="http://127.0.0.1:54324"

echo "== binding snapshot (ss -tlnp) =="
ss -tlnp 2>/dev/null | grep -E ':(5173|443|54321|54322|54324)\b' || echo "no listener lines matched"

# Probe EXECUTION failures (a probe that could not observe at all)
# are preserved in this script's exit status — a diagnostic run in
# which a probe failed is never reported as a successful run.
PROBE_FAILURES=0
echo "== probe B: app login action (identity: studio@verify.test) =="
node verification/otp-probe.mjs || PROBE_FAILURES=$((PROBE_FAILURES + 1))

echo "== probe A: direct GoTrue OTP (identity: client@verify.test) =="
node verification/otp-probe.mjs --direct || PROBE_FAILURES=$((PROBE_FAILURES + 1))

if [ "$PROBE_FAILURES" != "0" ]; then
	echo "diagnostic exit: $PROBE_FAILURES probe(s) failed to execute"
	exit 4
fi
echo "diagnostic sequence complete — Phase G was not run; the observations above are evidence, not conclusions"
exit 0
