#!/usr/bin/env bash
# P1886: pre-commit refuses an edge function without its own standard deno.json.
# Extracts the guard block from the REAL scripts/pre-commit-checks.sh and runs it against a copy of
# the REAL supabase/functions tree (gate 7d: controls mutate real files, not a synthetic fixture).
#   1. the tree as it is            -> exit 0
#   2. support-agent/deno.json gone -> non-zero, names support-agent
#   3. deno.json with a wrong map   -> non-zero
#   4. a staged _shared file only   -> exit 0 (shared code is not a function)
set -uo pipefail
ROOT="$(git rev-parse --show-toplevel)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
FAILS=0
BLOCK="$TMP/block.sh"
awk '/^# P1886: every staged edge function/{on=1} on{print} on&&/^fi$/{exit}' "$ROOT/scripts/pre-commit-checks.sh" > "$BLOCK"
grep -q 'FN_MAP_MISSING' "$BLOCK" || { echo "FAIL  guard block not found in pre-commit-checks.sh"; exit 1; }

run() {  # run <tree> <staged list>  -> prints output, returns 1 if ERRORS rose
  ( cd "$1" && RED= GREEN= NC= ERRORS=0 STAGED_EDGE_FNS_DENO="$2" bash -c ". '$BLOCK'; exit \$ERRORS" ) 2>&1
}
expect() {  # expect <name> <want: 0|1> <tree> <staged>
  out="$(run "$3" "$4")"; rc=$?; [ "$rc" -gt 0 ] && rc=1
  if [ "$rc" = "$2" ]; then echo "  PASS  $1"; else echo "  FAIL  $1 (exit $rc, wanted $2)"; echo "$out" | sed 's/^/        /'; FAILS=$((FAILS+1)); fi
  LAST="$out"
}
mk() { mkdir -p "$TMP/$1/supabase"; cp -R "$ROOT/supabase/functions" "$TMP/$1/supabase/"; }

ALL="$(cd "$ROOT" && ls supabase/functions/*/index.ts | grep -v _shared)"
mk real;    expect "real tree passes (all functions staged)" 0 "$TMP/real" "$ALL"
mk gone;    rm "$TMP/gone/supabase/functions/support-agent/deno.json"
            expect "support-agent without deno.json is refused" 1 "$TMP/gone" "supabase/functions/support-agent/index.ts"
            echo "$LAST" | grep -q 'support-agent' && echo "  PASS  refusal names support-agent" || { echo "  FAIL  refusal does not name support-agent"; FAILS=$((FAILS+1)); }
mk wrong;   echo '{"imports":{}}' > "$TMP/wrong/supabase/functions/call-push/deno.json"
            expect "deno.json without the shared map + lock is refused" 1 "$TMP/wrong" "supabase/functions/call-push/handler.ts"
            expect "a staged _shared file alone is not a function" 0 "$TMP/gone" ""
echo; [ "$FAILS" = 0 ] && echo "OK" || echo "$FAILS failure(s)"; exit $(( FAILS > 0 ))
