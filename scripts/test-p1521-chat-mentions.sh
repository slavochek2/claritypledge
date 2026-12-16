#!/usr/bin/env bash
# P1521: run the rolled-back behaviour test on the TEST database. --with-migration applies the P1521 migration inside the
# same transaction first, so it can be tested before it is applied.
set -euo pipefail
cd "$(dirname "$0")/.."
T=scripts/test-p1521-chat-mentions.sql
if [ "${1:-}" = "--with-migration" ]; then
  M=$(ls supabase/migrations/*_p1521_chat_mentions.sql)
  if grep -qiE '^\s*(COMMIT|ROLLBACK)\s*;' "$M"; then echo "the migration ends its own transaction: refused" >&2; exit 1; fi
  out=$( { echo 'BEGIN;'; cat "$M"; sed -E '0,/^BEGIN;$/s/^BEGIN;$//' "$T" | awk 'BEGIN{d=0} !d && /^BEGIN;$/ {d=1; next} {print}'; } | scripts/selfhosted/run-test-sql.sh )
else
  out=$(scripts/selfhosted/run-test-sql.sh < "$T")
fi
echo "$out"
grep -q 'P1521 ALL PASS' <<<"$out"
