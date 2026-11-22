#!/usr/bin/env bash
# run.sh — orchestrate the isolated approval-loop verification inside
# one GitHub-hosted runner. The app and the mail sink bind
# 127.0.0.1; the local Supabase stack binds 0.0.0.0 on the runner
# (the CLI's own warning says so) — "isolated" means a separate
# stack with synthetic data on an ephemeral runner, not
# loopback-only networking. Every credential is generated in-run,
# masked before any later step runs, and scrubbed from the
# evidence before upload; a credential-class pattern gate
# (pattern-gate.mjs) fails publication closed if any unregistered
# credential class survives scrubbing. No hosted Supabase
# project is linked or touched; no repository secrets exist in this
# workflow.
#
# Outbound destinations (record, updated attempt 8): the runner
# pulls the pinned stack images (public.ecr.aws/supabase/*,
# including imgproxy since attempt 6) and npm packages; the app
# under verification additionally makes one real outbound HTTPS
# call of its own — the stripe-connect webhook route's defensive
# payment-intent lookup to api.stripe.com with the run's
# fabricated test key (observed in attempt 7's app.log:
# authentication failure, caught by the route, flow proceeds
# via the session path). No credential or behavior change is
# attached to this note; it records the destination so the
# run's egress is never a surprise.
#
# Evidence hygiene: raw logs are written ONLY under .verify-tmp/raw,
# which is never uploaded. The one uploaded directory,
# verify-artifacts/, receives exclusively sanitized copies of an
# explicit allowlist, produced by sanitize(). sanitize() runs after
# every phase AND on script exit (trap), so an early failure cannot
# bypass it; if sanitization itself fails, a file is simply absent —
# raw output is never uploaded as a fallback.
#
# Exit codes: 0 = all assertions passed; 1 = assertion failures
# (results.json has them); 2 = fixture failure; 3 = environment /
# phase failure (phase-failure.json has the phase and message).
set -uo pipefail

TMP="$PWD/.verify-tmp"
RAW="$TMP/raw"
OUT="$PWD/verify-artifacts"
MIG="$TMP/migwork"
mkdir -p "$RAW" "$OUT"
exec > >(tee "$RAW/run.log") 2>&1

SECRETS_FILE="$TMP/secret-values.txt"
export VERIFY_SECRETS_FILE="$SECRETS_FILE"
: > "$SECRETS_FILE"
mask() { # mask <value> — register for log masking + artifact scrubbing
	[ -n "${1:-}" ] || return 0
	echo "::add-mask::$1"
	grep -qxF "$1" "$SECRETS_FILE" || echo "$1" >> "$SECRETS_FILE"
}
ALLOWLIST_CSV="run.log,candidate-hashes.txt,migrate-phase1.log,migrate-phase2.log,drift.log,migrate-status.txt,fixtures.json,results.json,app.log,stack-start.log,phase-failure.json,mail-sink.jsonl,sanitize-selftest.log"
SANITIZED="$TMP/sanitized"
SELFTEST_OK=0
publish_marker() { # fail-closed: the upload dir holds ONLY this marker
	rm -f "$OUT"/* 2>/dev/null
	printf '%s\n' 'Sanitization failed; evidence withheld.' > "$OUT/SANITIZATION-FAILED.txt"
}
sanitize() {
	# Scrub into a PRIVATE staging dir (recreated fresh each pass,
	# never the upload dir), by literal replacement (sanitize.mjs),
	# then publish via publish.sh: allowlist-only, assembled in a
	# swap dir, verified byte-for-byte. Any failure at any step —
	# including a failed self-test gate — leaves the fixed marker
	# and nothing else: no partial, stale, or raw logs are ever
	# uploadable, and no copy error is suppressed.
	if [ "$SELFTEST_OK" != "1" ]; then publish_marker; return; fi
	rm -rf "$SANITIZED"
	if node verification/sanitize.mjs --raw "$RAW" --secrets "$SECRETS_FILE" --out "$SANITIZED" --files "$ALLOWLIST_CSV" >> "$RAW/run.log" 2>&1; then
		if node verification/pattern-gate.mjs "$SANITIZED" >> "$RAW/run.log" 2>&1; then
			bash verification/publish.sh "$RAW" "$SANITIZED" "$OUT" "$ALLOWLIST_CSV" >> "$RAW/run.log" 2>&1 || publish_marker
		else
			echo '{"phase": "sanitize-pattern-gate", "error": "credential-class pattern survived sanitization; evidence withheld"}' > "$RAW/phase-failure.json"
			: > "$TMP/pattern-gate.failed"
			publish_marker
		fi
	else
		publish_marker
	fi
}
trap sanitize EXIT
fail() { # fail <phase> <message>
	echo "{\"phase\": \"$1\", \"error\": \"$2\"}" > "$RAW/phase-failure.json"
	echo "PHASE FAILURE [$1]: $2"
	exit 3
}

echo "== Phase A0: sanitizer self-test (fail-closed gate) =="
if node verification/sanitize-selftest.mjs > "$RAW/sanitize-selftest.log" 2>&1; then
	SELFTEST_OK=1
	echo "sanitizer self-test passed"
else
	fail "sanitize-selftest" "sanitizer self-test failed; run aborted fail-closed, evidence withheld"
fi

echo "== Phase A: candidate integrity (reviewed manifest) =="
sha256sum -c verification/candidate-manifest.sha256 | tee "$RAW/candidate-hashes.txt" \
	|| fail "candidate-hashes" "candidate files do not match the reviewed manifest"
sanitize

echo "== Phase A1: assemble the migration workdir + dependency preflight =="
# The migration runner is copied WITH its sibling dependency
# structure (every scripts/*.mjs), never as a lone file: run
# 44895176327 died because migrate.mjs was copied without its
# sibling migrateLogic.mjs. The closure preflight proves the
# assembled copy can resolve every relative import BEFORE the
# stack is started.
mkdir -p "$MIG/scripts" "$MIG/migrations"
cp scripts/*.mjs "$MIG/scripts/"
for f in migrations/*.sql; do
	case "$(basename "$f")" in 066_*) ;; *) cp "$f" "$MIG/migrations/" ;; esac
done
node verification/check-deps.mjs "$MIG/scripts/migrate.mjs" \
	|| fail "deps-preflight" "migration runner dependency closure incomplete in the assembled workdir (see run.log)"
sanitize

echo "== Phase B: generate local-only credentials =="
export STRIPE_SECRET_KEY="sk_test_$(openssl rand -hex 24)"
export STRIPE_WEBHOOK_SECRET="whsec_$(openssl rand -hex 24)"
export STRIPE_CONNECT_WEBHOOK_SECRET="whsec_$(openssl rand -hex 24)"
export RESEND_API_KEY="re_$(openssl rand -hex 16)"
export VERIFY_STUDIO_PASSWORD="Pw-$(openssl rand -hex 12)"
export VERIFY_CLIENT_PASSWORD="Pw-$(openssl rand -hex 12)"
export VERIFY_STRANGER_PASSWORD="Pw-$(openssl rand -hex 12)"
export VERIFY_PROBE_PASSWORD="Pw-$(openssl rand -hex 12)"
for v in STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET STRIPE_CONNECT_WEBHOOK_SECRET RESEND_API_KEY VERIFY_STUDIO_PASSWORD VERIFY_CLIENT_PASSWORD VERIFY_STRANGER_PASSWORD VERIFY_PROBE_PASSWORD; do
	mask "${!v}"
done

echo "== Phase B2: local mail sink for the app's email API =="
sudo -n true 2>/dev/null || fail "mail-sink" "passwordless sudo unavailable; cannot bind the sink or edit hosts"
openssl req -x509 -newkey rsa:2048 -keyout "$TMP/sink-key.pem" -out "$TMP/sink-cert.pem" \
	-days 1 -nodes -subj "/CN=api.resend.com" \
	-addext "subjectAltName=DNS:api.resend.com" > /dev/null 2>&1 \
	|| fail "mail-sink" "could not generate the sink certificate"
grep -q 'api.resend.com' /etc/hosts || echo '127.0.0.1 api.resend.com' | sudo tee -a /etc/hosts > /dev/null
export SINK_KEY="$TMP/sink-key.pem"
export SINK_CERT="$TMP/sink-cert.pem"
export MAIL_SINK_LOG="$RAW/mail-sink.jsonl"
: > "$MAIL_SINK_LOG"
(sudo -n env SINK_KEY="$SINK_KEY" SINK_CERT="$SINK_CERT" MAIL_SINK_LOG="$MAIL_SINK_LOG" \
	node verification/mail-sink.mjs > "$TMP/sink.out" 2>&1 & echo $! > "$TMP/sink.pid")
for i in $(seq 1 15); do
	if curl -sk -o /dev/null https://127.0.0.1:443/; then break; fi
	sleep 1
	[ "$i" = "15" ] && fail "mail-sink" "sink did not answer on 127.0.0.1:443 (see .verify-tmp/sink.out)"
done
echo "mail sink recording on 127.0.0.1:443 (api.resend.com resolves locally)"
sanitize

echo "== Phase C: start the isolated Supabase stack =="
STACK="$TMP/stack"
mkdir -p "$STACK/supabase"
cp verification/supabase-config.toml "$STACK/supabase/config.toml"
# The config's magic-link template must be in place before the
# stack starts: the CLI resolves content_path against the project
# root (the start working directory, $STACK), so
# ./supabase/templates/magic-link.html lands exactly here.
mkdir -p "$STACK/supabase/templates"
cp verification/templates/magic-link.html "$STACK/supabase/templates/magic-link.html"
# Startup output is captured PRIVATELY: it can contain the stack's
# generated keys before they are collected and masked. Only the
# sanitized copy (produced after masking) joins the evidence.
(cd "$STACK" && supabase start -x studio,analytics,logflare,vector,realtime,edge-runtime,pooler) \
	> "$TMP/stack-start.private.log" 2>&1 \
	|| fail "stack-start" "supabase start failed (private log withheld; sanitized copy in evidence)"
(cd "$STACK" && supabase status -o env) > "$TMP/stack.env" 2>/dev/null \
	|| fail "stack-status" "supabase status failed"
getenv2() { grep -E "^$1=" "$TMP/stack.env" | head -1 | cut -d= -f2- | tr -d '"'; }
export SUPABASE_URL="$(getenv2 API_URL)"
export PUBLIC_SUPABASE_URL="$SUPABASE_URL"
export PUBLIC_SUPABASE_ANON_KEY="$(getenv2 ANON_KEY)"
export SUPABASE_SERVICE_ROLE_KEY="$(getenv2 SERVICE_ROLE_KEY)"
mask "$PUBLIC_SUPABASE_ANON_KEY"
mask "$SUPABASE_SERVICE_ROLE_KEY"
cp "$TMP/stack-start.private.log" "$RAW/stack-start.log"
# The CLI banner also prints credential fields that `supabase status
# -o env` does not hand this script under a name masked above — the
# sb_publishable_/sb_secret_ pair and the storage S3 pair appear only
# as banner table rows (attempt 3's sanitized stack-start.log kept
# them). Extract those values by their row labels from the PRIVATE
# banner and register them like every other value; also register the
# status-env database URL whole (it carries the local password).
# The pattern gate in sanitize() is the class-level backstop if any
# of these labels ever change.
# Extraction FAILS THE RUN if any expected field is missing or
# empty (banner-values.mjs): a registration step that silently finds
# nothing is how attempt 3 shipped unregistered credentials.
banner_tmp="$TMP/banner-values.txt"
if ! node verification/banner-values.mjs "$TMP/stack-start.private.log" > "$banner_tmp"; then
	fail "stack-credentials" "a banner credential field was missing or empty; refusing to run with unregistered stack credentials (see run.log)"
fi
while IFS= read -r v; do mask "$v"; done < "$banner_tmp"
rm -f "$banner_tmp"
DB_URL_VALUE="$(getenv2 DB_URL)"
[ -n "$DB_URL_VALUE" ] || fail "stack-credentials" "supabase status did not provide DB_URL; refusing to run with an unregistered database URL"
mask "$DB_URL_VALUE"
DB_CONTAINER="supabase_db_miseverify"
psql_local() { docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
psql_local -c 'select 1' > /dev/null || fail "stack-db" "local database container not answering"
sanitize

echo "== Phase D: two-phase migration protocol (066 withheld, drift, 066) =="
psql_local -c "create schema if not exists supabase_migrations;
	create table if not exists supabase_migrations.schema_migrations
	(version text primary key, name text, statements text[]);" \
	|| fail "ledger" "could not prepare the migration ledger"
# $MIG was assembled and closure-checked in Phase A1.
export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
node "$MIG/scripts/migrate.mjs" > "$RAW/migrate-phase1.log" 2>&1 \
	|| fail "migrate-phase1" "migration chain to the pre-066 baseline failed (see migrate-phase1.log)"
psql_local < verification/drift.sql > "$RAW/drift.log" 2>&1 \
	|| fail "drift" "production-drift reproduction failed (see drift.log)"
cp migrations/066_deliverable_versions.sql "$MIG/migrations/"
node "$MIG/scripts/migrate.mjs" > "$RAW/migrate-phase2.log" 2>&1 \
	|| fail "migrate-phase2" "applying candidate 066 failed (see migrate-phase2.log)"
node "$MIG/scripts/migrate.mjs" --status > "$RAW/migrate-status.txt" 2>&1 || true
sanitize

echo "== Phase E: synthetic fixtures =="
psql_local -t -A -c "select coalesce(json_object_agg(table_name, cols), '{}'::json) from (
	select table_name, json_agg(json_build_object('column', column_name, 'type', data_type, 'nullable', is_nullable, 'default', column_default) order by ordinal_position) as cols
	from information_schema.columns
	where table_schema = 'public'
		and table_name in ('users','projects','project_files','deliverables','invoices','project_milestones')
	group by table_name) s;" > verification/schema.json \
	|| fail "schema-snapshot" "could not read the migrated schema for the fixture preflight"
export FIXTURE_SCHEMA="verification/schema.json"
export FIXTURES_OUT="$RAW/fixtures.json"
node verification/fixtures.mjs || exit 2
sanitize

echo "== Phase F: start the candidate app against the local stack =="
cat > .env.local <<EOF
PUBLIC_SUPABASE_URL=$SUPABASE_URL
PUBLIC_SUPABASE_ANON_KEY=$PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=$SUPABASE_SERVICE_ROLE_KEY
STRIPE_SECRET_KEY=$STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET=$STRIPE_WEBHOOK_SECRET
STRIPE_CONNECT_WEBHOOK_SECRET=$STRIPE_CONNECT_WEBHOOK_SECRET
RESEND_API_KEY=$RESEND_API_KEY
EOF
export APP_URL="http://127.0.0.1:5173"
export MAILPIT_URL="http://127.0.0.1:54324"
export FIXTURES="$RAW/fixtures.json"
export RESULTS_OUT="$RAW/results.json"
export NODE_EXTRA_CA_CERTS="$TMP/sink-cert.pem"
# setsid: the app leads its own process GROUP, and app.pid records
# that group id, so the workflow cleanup can kill npm, vite, and
# every descendant together instead of orphaning the dev server.
(setsid env NODE_EXTRA_CA_CERTS="$NODE_EXTRA_CA_CERTS" npm run dev -- --host 127.0.0.1 --port 5173 > "$RAW/app.log" 2>&1 & echo $! > "$PWD/app.pid")
for i in $(seq 1 60); do
	if curl -s -o /dev/null "http://127.0.0.1:5173/login"; then break; fi
	sleep 2
	[ "$i" = "60" ] && fail "app-start" "candidate app did not answer on 127.0.0.1:5173 (see app.log)"
done
echo "app answering on $APP_URL"
sanitize

# Diagnostic stop (reproduction only): VERIFY_STOP_AFTER=f ends the
# run here — stack and app stay up for otp-probe.mjs, Phase G never
# executes, and results.json is never produced. Unset in the verify
# workflow, where behavior is unchanged.
if [ "${VERIFY_STOP_AFTER:-}" = "f" ]; then
	echo "== Diagnostic stop: VERIFY_STOP_AFTER=f — Phase G not run =="
	# A sanitizer-gate failure during any earlier phase keeps its
	# failure status here too: the diagnostic stop never converts a
	# withheld-evidence run into a successful exit.
	[ -f "$TMP/pattern-gate.failed" ] && exit 3
	exit 0
fi

echo "== Phase G: the four HTTP observations =="
node verification/http-verify.mjs
VERIFY_EXIT=$?
sanitize
rm -f .env.local
[ -f "$TMP/pattern-gate.failed" ] && exit 3
exit $VERIFY_EXIT
