#!/usr/bin/env bash
# P1944: run the rolled-back Remove and Undo test on the TEST database. --with-migration [file] applies the P1944 migration
# (or the given file, to prove the test can fail) inside the same transaction first.
set -euo pipefail
cd "$(dirname "$0")/.."
T=scripts/test-p1944-brand-marker.sql
if [ "${1:-}" = "--with-migration" ]; then
  M=(supabase/migrations/*_p1944_*.sql)
  [ -z "${2:-}" ] || M=("$2")
  if grep -qiE '^\s*(COMMIT|ROLLBACK)\s*;' "${M[@]}"; then echo "a migration ends its own transaction: refused" >&2; exit 1; fi
  out=$( { echo 'BEGIN;'; cat "${M[@]}"; awk '!d && /^BEGIN;$/ {d=1; next} {print}' "$T"; } | scripts/selfhosted/run-test-sql.sh )
else
  out=$(scripts/selfhosted/run-test-sql.sh < "$T")
fi
echo "$out"
grep -q 'P1944 ALL PASS' <<<"$out"
