#!/usr/bin/env bash
# tests/rls-gate/run.sh — RLS tenant-isolation gate harness.
#
# Builds the Mise schema from migrations/ on a DISPOSABLE PostgreSQL 16
# (never a real Supabase project, never production), seeds the fixture
# tenants, and runs the hand-written pgTAP suite in
# tests/rls-gate/010_tenant_isolation.sql. The suite is the gate: this
# script exits non-zero if any assertion fails.
#
# Modes:
#   --docker   Start a throwaway postgres:16 container (CI mode).
#              Requires docker. The container is removed on exit.
#   --url      Use RLS_GATE_DATABASE_URL (an existing DISPOSABLE
#              database the harness may rebuild from scratch).
# With neither flag, --url is used when RLS_GATE_DATABASE_URL is set,
# else --docker when docker is available.
#
# Env:
#   RLS_GATE_REGRESSION=1   Apply regression_loosen_projects_select.sql
#                           after the fixtures. The suite MUST then
#                           fail on the named cross-tenant assertion.
#   RLS_GATE_SUPPLEMENT=1   After the gate, run rlsautotest (must be on
#                           PATH) against the built database, emit its
#                           generated suite into $RLS_GATE_OUT and run
#                           it. Report only: its result never changes
#                           the exit code — the hand-written suite
#                           defines correctness.
#   RLS_GATE_OUT            Output dir for logs/artifacts
#                           (default: ./rls-gate-out).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
OUT="${RLS_GATE_OUT:-$REPO_ROOT/rls-gate-out}"
mkdir -p "$OUT"
MODE="${1:-}"
if [ -z "$MODE" ]; then
    if [ -n "${RLS_GATE_DATABASE_URL:-}" ]; then MODE="--url";
    elif command -v docker >/dev/null 2>&1; then MODE="--docker";
    else echo "run.sh: no mode available (set RLS_GATE_DATABASE_URL or install docker)" >&2; exit 2; fi
fi

CONTAINER=""
cleanup() { if [ -n "$CONTAINER" ]; then docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT

DBURL=""
case "$MODE" in
    --docker)
        PORT="${RLS_GATE_PORT:-54399}"
        CONTAINER="$(docker run -d --rm -e POSTGRES_HOST_AUTH_METHOD=trust \
            -p "127.0.0.1:$PORT:5432" postgres:16)"
        DBURL="postgres://postgres@127.0.0.1:$PORT/postgres"
        for _ in $(seq 1 60); do
            if psql "$DBURL" -tAc 'select 1' >/dev/null 2>&1; then break; fi
            sleep 1
        done
        # pgTAP ships with the Debian/Ubuntu postgresql-16-pgtap
        # package; the postgres image carries the PGDG repo.
        docker exec "$CONTAINER" sh -c \
            'apt-get update -qq && apt-get install -y -qq postgresql-16-pgtap >/dev/null'
        # The adopted supabase-test-helpers are pure SQL: vendor them
        # into the container's extension directory.
        SHAREDIR="$(docker exec "$CONTAINER" pg_config --sharedir)"
        docker cp "$HERE/vendor/supabase_test_helpers.control" \
            "$CONTAINER:$SHAREDIR/extension/supabase_test_helpers.control"
        docker cp "$HERE/vendor/supabase_test_helpers--0.0.6.sql" \
            "$CONTAINER:$SHAREDIR/extension/supabase_test_helpers--0.0.6.sql"
        ;;
    --url)
        DBURL="${RLS_GATE_DATABASE_URL:?RLS_GATE_DATABASE_URL must name a DISPOSABLE database}"
        HAVE_HELPERS="$(psql "$DBURL" -tAc "select 1 from pg_available_extensions where name='supabase_test_helpers'" || true)"
        if [ "$HAVE_HELPERS" != "1" ]; then
            # --url mode targets a database on this host: pg_config
            # reports its sharedir.
            SHAREDIR="$(pg_config --sharedir)"
            cp "$HERE/vendor/supabase_test_helpers.control" "$SHAREDIR/extension/"
            cp "$HERE/vendor/supabase_test_helpers--0.0.6.sql" "$SHAREDIR/extension/"
        fi
        HAVE_PGTAP="$(psql "$DBURL" -tAc "select 1 from pg_available_extensions where name='pgtap'" || true)"
        if [ "$HAVE_PGTAP" != "1" ]; then
            echo "run.sh: pgTAP is not available on the target database." >&2
            echo "Install postgresql-16-pgtap (1.3.2) on the database host, or use --docker." >&2
            exit 2
        fi
        ;;
    *) echo "run.sh: unknown mode '$MODE' (use --docker or --url)" >&2; exit 2 ;;
esac

PSQL=(psql "$DBURL" -X -v ON_ERROR_STOP=1 -q)

echo "== rls-gate: shim + extensions"
"${PSQL[@]}" -f "$HERE/shim.sql"
"${PSQL[@]}" -c 'CREATE EXTENSION IF NOT EXISTS pgtap;'
"${PSQL[@]}" -c "CREATE EXTENSION IF NOT EXISTS supabase_test_helpers VERSION '0.0.6';"

echo "== rls-gate: migrations (runner order: numeric prefix, name tiebreak)"
python3 - "$REPO_ROOT/migrations" > "$OUT/migration-order.txt" <<'PYEOF'
import re, sys, pathlib
files = [p for p in pathlib.Path(sys.argv[1]).glob('*.sql')]
def key(p):
    m = re.match(r'(\d+)', p.name)
    return (int(m.group(1)) if m else 0, p.name)
for p in sorted(files, key=key):
    print(p)
PYEOF
while IFS= read -r migration; do
    "${PSQL[@]}" -f "$migration"
done < "$OUT/migration-order.txt"
echo "   applied: $(wc -l < "$OUT/migration-order.txt") files"

echo "== rls-gate: fixtures"
"${PSQL[@]}" -f "$HERE/fixtures.sql"

if [ "${RLS_GATE_REGRESSION:-0}" = "1" ]; then
    echo "== rls-gate: DELIBERATE REGRESSION (loosened projects select policy)"
    "${PSQL[@]}" -f "$HERE/regression_loosen_projects_select.sql"
fi

echo "== rls-gate: hand-written pgTAP suite"
set +e
psql "$DBURL" -X -v ON_ERROR_STOP=1 -q -A -t -f "$HERE/010_tenant_isolation.sql" \
    > "$OUT/tap.log" 2> "$OUT/tap.err"
SUITE_RC=$?
set -e
cat "$OUT/tap.log"
if [ -s "$OUT/tap.err" ]; then cat "$OUT/tap.err" >&2; fi
GATE_RC=0
if [ $SUITE_RC -ne 0 ] || grep -q '^not ok' "$OUT/tap.log"; then GATE_RC=1; fi
if ! grep -q '^1\.\.' "$OUT/tap.log"; then
    echo "run.sh: no TAP plan found — the suite did not run to completion" >&2
    GATE_RC=1
fi
echo "== rls-gate: hand-written suite $([ $GATE_RC -eq 0 ] && echo PASS || echo FAIL)"

if [ "${RLS_GATE_SUPPLEMENT:-0}" = "1" ]; then
    echo "== rls-gate: rlsautotest supplement (report-only)"
    if command -v rlsautotest >/dev/null 2>&1; then
        set +e
        rlsautotest --db-url "$DBURL" --schema public \
            --emit "$OUT/rlsautotest-emit" > "$OUT/rlsautotest.log" 2>&1
        RA_RC=$?
        set -e
        if [ $RA_RC -eq 0 ] && [ -d "$OUT/rlsautotest-emit/tests" ]; then
            SUP_LOG="$OUT/rlsautotest-tap.log"; : > "$SUP_LOG"
            while IFS= read -r f; do
                psql "$DBURL" -X -q -A -t -f "$f" >> "$SUP_LOG" 2>&1
            done < <(find "$OUT/rlsautotest-emit/tests" -name '*.sql' | sort)
            echo "   supplement suite: $(grep -c '^ok' "$SUP_LOG" || true) ok, $(grep -c '^not ok' "$SUP_LOG" || true) not ok (report-only)"
        else
            echo "   SUPPLEMENT UNAVAILABLE: rlsautotest exited $RA_RC — see rlsautotest.log (gate result unchanged)"
        fi
    else
        echo "   rlsautotest not on PATH — supplement skipped (gate result unchanged)"
    fi
fi

exit $GATE_RC
