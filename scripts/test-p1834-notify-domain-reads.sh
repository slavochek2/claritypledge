#!/bin/bash
# scripts/test-p1834-notify-domain-reads.sh — P1834 canary.
#
# The notify-domain secret is optional by design (P1815 RD9, P1810): the deploy guard must never
# hold a function for it. This checks the guard's verdict on the repo's real functions tree:
#   1. --pin-optional passes (no read is classed required or required-empty, at least one optional);
#   2. --parse-only lists MAILGUN_DOMAIN_NOTIFY on the OPTIONAL line and on no blocking line.
# Failed before P1834's fix, naming send-message-alerts/index.ts:26.
#
# Output contract (shell-safety): status lines use ':' only, never redirect characters.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GUARD="$ROOT/scripts/check-edge-function-secrets.sh"
pass=0; fail=0
ok()  { echo "  OK   $1"; pass=$((pass + 1)); }
bad() { echo "  FAIL $1"; fail=$((fail + 1)); }

echo "P1834: the notify-domain secret never holds a deploy"

out="$(bash "$GUARD" --pin-optional 2>&1)"; rc=$?
if [ "$rc" -eq 0 ]; then ok "--pin-optional passes on the real tree"; else bad "--pin-optional exit $rc"; echo "$out" | sed 's/^/       /'; fi

parsed="$(bash "$GUARD" --parse-only 2>&1)"
blocking="$(echo "$parsed" | grep -E '^REQUIRED' | grep -c 'MAILGUN_DOMAIN_NOTIFY')"
optional="$(echo "$parsed" | grep -E '^OPTIONAL' | grep -c 'MAILGUN_DOMAIN_NOTIFY')"
if [ "$blocking" -eq 0 ]; then ok "not on a REQUIRED or REQUIRED-EMPTY line"; else bad "listed on a blocking line"; fi
if [ "$optional" -eq 1 ]; then ok "listed on the OPTIONAL line"; else bad "not on the OPTIONAL line"; fi

echo ""
echo "P1834: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
