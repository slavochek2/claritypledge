#!/usr/bin/env bash
# P1930: run the rolled-back behaviour test on the TEST database. --with-migration applies the P1930 migrations inside the
# same transaction first, so they can be tested before they are applied.
set -euo pipefail
cd "$(dirname "$0")/.."
T=scripts/test-p1930-app-message-notifications.sql
if [ "${1:-}" = "--with-migration" ]; then
  M=(supabase/migrations/*_p1930_*.sql)
  if grep -qiE '^\s*(COMMIT|ROLLBACK)\s*;' "${M[@]}"; then echo "a migration ends its own transaction: refused" >&2; exit 1; fi
  out=$( { echo 'BEGIN;'; cat "${M[@]}"; sed -E '0,/^BEGIN;$/s/^BEGIN;$//' "$T" | awk 'BEGIN{d=0} !d && /^BEGIN;$/ {d=1; next} {print}'; } | scripts/selfhosted/run-test-sql.sh )
else
  out=$(scripts/selfhosted/run-test-sql.sh < "$T")
fi
echo "$out"
grep -q 'P1930 ALL PASS' <<<"$out"
