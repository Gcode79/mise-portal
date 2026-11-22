#!/usr/bin/env bash
# publish.sh — publish the sanitized allowlist into the upload
# directory, fail-closed.
#
#   publish.sh RAW_DIR SANITIZED_DIR OUT_DIR ALLOWLIST_CSV
#
# Rules:
# - Only allowlisted files are copied, and only from the sanitized
#   staging directory. An allowlisted file that exists raw but has
#   no staged copy is a publication failure.
# - Copies are assembled in a swap directory OUTSIDE the upload
#   directory, then moved in and verified byte-for-byte.
# - ANY failure — missing staged copy, copy error, verification
#   mismatch — clears the upload directory and leaves only the
#   fixed, credential-free failure marker. A partial or stale
#   evidence set is never uploadable.
set -uo pipefail

RAW="$1"; SANITIZED="$2"; OUT="$3"; LIST="$4"
marker() {
	mkdir -p "$OUT"
	rm -f "$OUT"/* 2>/dev/null
	printf '%s\n' 'Sanitization failed; evidence withheld.' > "$OUT/SANITIZATION-FAILED.txt"
}
mkdir -p "$OUT" || { echo 'publish: cannot create the upload directory'; exit 1; }

SWAP="$(dirname "$OUT")/.publish-swap"
rm -rf "$SWAP"
mkdir -p "$SWAP" || { marker; exit 1; }

fail=0
IFS=',' read -ra names <<< "$LIST"
for name in "${names[@]}"; do
	[ -n "$name" ] || continue
	if [ -f "$RAW/$name" ] && [ ! -f "$SANITIZED/$name" ]; then
		echo "publish: staged copy missing for $name"
		fail=1
	fi
	if [ -f "$SANITIZED/$name" ]; then
		cp "$SANITIZED/$name" "$SWAP/$name" || { echo "publish: copy failed for $name"; fail=1; }
	fi
done
if [ "$fail" = "1" ]; then
	rm -rf "$SWAP"
	marker
	exit 1
fi

rm -f "$OUT"/* 2>/dev/null
for f in "$SWAP"/*; do
	[ -e "$f" ] || continue
	cp "$f" "$OUT/" || { marker; rm -rf "$SWAP"; exit 1; }
done
for name in "${names[@]}"; do
	[ -f "$SANITIZED/$name" ] || continue
	if ! cmp -s "$SANITIZED/$name" "$OUT/$name"; then
		echo "publish: verification failed for $name"
		marker
		rm -rf "$SWAP"
		exit 1
	fi
done
rm -rf "$SWAP"
exit 0
