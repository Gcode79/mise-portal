#!/usr/bin/env bash
# repro-diagnose.test.sh — synthetic exit-status tests for
# repro-diagnose.sh. Builds a throwaway tree with a STUB run.sh
# (creates the stack dir, exits a chosen code), a STUB otp-probe.mjs
# (records that it ran; exits a chosen code per mode), and a fake
# `supabase` on PATH. No stack, no network. Covers:
#   1. all steps succeed        -> diagnostic exit 0
#   2. app probe fails          -> diagnostic exit nonzero
#   3. direct probe fails       -> diagnostic exit nonzero
#   4. run.sh fails (e.g. the sanitizer pattern gate, exit 3)
#                                 -> diagnostic exit nonzero AND the
#                                    probes never run
# Run: bash verification/repro-diagnose.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/verification" "$T/bin"
cp "$HERE/repro-diagnose.sh" "$T/verification/"

cat > "$T/verification/run.sh" <<'EOF'
#!/usr/bin/env bash
mkdir -p .verify-tmp/stack
exit "${STUB_RUN_EXIT:-0}"
EOF
cat > "$T/verification/otp-probe.mjs" <<'EOF'
import { appendFileSync } from 'node:fs';
appendFileSync(process.env.PROBE_MARKER, 'ran\n');
process.exit(
	process.argv.includes('--direct')
		? Number(process.env.STUB_DIRECT_EXIT || 0)
		: Number(process.env.STUB_APP_EXIT || 0)
);
EOF
cat > "$T/bin/supabase" <<'EOF'
#!/usr/bin/env bash
echo 'API_URL=http://127.0.0.1:54321'
echo 'ANON_KEY=stub-anon-key'
EOF
chmod +x "$T/bin/supabase"
export PATH="$T/bin:$PATH"
export PROBE_MARKER="$T/marker"

passed=0; total=0
check() { # check <name> <0|1>
	total=$((total + 1))
	if [ "$2" = "0" ]; then echo "PASS $1"; passed=$((passed + 1)); else echo "FAIL $1"; fi
}
run_case() { # run_case <run_exit> <app_exit> <direct_exit> -> prints diagnose exit
	STUB_RUN_EXIT="$1" STUB_APP_EXIT="$2" STUB_DIRECT_EXIT="$3" \
		bash -c 'cd "$1" && bash verification/repro-diagnose.sh' _ "$T" > "$T/out.log" 2>&1
	echo $?
}

rm -f "$PROBE_MARKER"
code="$(run_case 0 0 0)"
[ "$code" = "0" ]; check "all steps succeed -> diagnostic exit 0" $?
[ -f "$PROBE_MARKER" ]; check "probes ran in the success case" $?

rm -f "$PROBE_MARKER"
code="$(run_case 0 3 0)"
[ "$code" != "0" ]; check "app probe execution failure -> nonzero diagnostic exit" $?

rm -f "$PROBE_MARKER"
code="$(run_case 0 0 3)"
[ "$code" != "0" ]; check "direct probe execution failure -> nonzero diagnostic exit" $?

rm -f "$PROBE_MARKER"
code="$(run_case 3 0 0)"
[ "$code" != "0" ]; check "run.sh failure (pattern gate, exit 3) -> nonzero diagnostic exit" $?
[ ! -f "$PROBE_MARKER" ]; check "probes never run when run.sh fails" $?

echo ""
echo "$passed/$total diagnose checks passed"
[ "$passed" = "$total" ]
