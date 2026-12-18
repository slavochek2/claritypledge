#!/usr/bin/env bash
# P1555: run the rolled-back behaviour test of Support's database rules on the TEST database.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(scripts/selfhosted/run-test-sql.sh < scripts/test-p1555-support-db.sql)
echo "$out"
grep -q 'P1555 ALL PASS' <<<"$out"
