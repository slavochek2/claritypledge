#!/bin/bash
# scripts/test-p1834-notify-domain-reads.sh — P1834 canary.
#
# The notify-domain secret is optional by design (P1815 RD9, P1810): the deploy guard must never
# hold a function for it. This checks the guard's verdict on the repo's real functions tree:
#   1. --pin-optional passes (no read is classed required or required-empty, at least one optional);
#   2. --parse-only lists MAILGUN_DOMAIN_NOTIFY on the OPTIONAL line and on no blocking line;
#   3. the real prod deploy preflight lets send-message-alerts through without that secret (see 3.).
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

FNS="$ROOT/supabase/functions"   # always explicit: --parse-only otherwise scans the CURRENT directory's repo
out="$(bash "$GUARD" --pin-optional --scan-dir "$FNS" 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && echo "$out" | grep -qx 'pin-optional: PASS'; then ok "--pin-optional passes on the real tree"; else bad "--pin-optional exit $rc"; echo "$out" | sed 's/^/       /'; fi

parsed="$(bash "$GUARD" --parse-only --scan-dir "$FNS" 2>&1)"
blocking="$(echo "$parsed" | grep -E '^REQUIRED' | grep -cw 'MAILGUN_DOMAIN_NOTIFY')"
optional="$(echo "$parsed" | grep -E '^OPTIONAL' | grep -cw 'MAILGUN_DOMAIN_NOTIFY')"
if [ "$blocking" -eq 0 ]; then ok "not on a REQUIRED or REQUIRED-EMPTY line"; else bad "listed on a blocking line"; fi
if [ "$optional" -eq 1 ]; then ok "listed on the OPTIONAL line"; else bad "not on the OPTIONAL line"; fi

# 3. The real prod deploy preflight (scripts/lib/prod-functions.sh) on the real functions tree, with a
#    stubbed secret inventory holding every secret the tree requires except the notify domain, the
#    message-alerts TEST allowlist (test-only) and GHOST_ADMIN_API_KEY. The last is genuinely
#    required, so newsletter-subscription must still be held: the control that the guard still bites.
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/wd"
cat > "$T/bin/supabase" <<'STUB'
#!/bin/bash
if [ "$1 $2" = "secrets list" ]; then
  out='{"secrets":['; sep=""; IFS=, read -ra n <<< "$STUB_SECRETS"
  for x in "${n[@]}"; do out="$out$sep{\"name\":\"$x\"}"; sep=","; done
  echo "$out]}"; exit 0
fi
exit 2
STUB
chmod +x "$T/bin/supabase"
inv="$(echo "$parsed" | sed -n 's/^REQUIRED[^:]*: //p' | tr ' ' '\n' | grep -v '^$' \
  | grep -vxE 'MAILGUN_DOMAIN_NOTIFY|MESSAGE_ALERTS_TEST_RECIPIENTS|GHOST_ADMIN_API_KEY' | sort -u | paste -sd, -)"
( source "$ROOT/scripts/lib/prod-functions.sh"
  PATH="$T/bin:$PATH" CP_PROD_PROJECT_REF_EXPECTED=stubref STUB_SECRETS="$inv" \
    prodfn_preflight stubref "$FNS" "$ROOT/scripts/lib/function-input-hash.py" "$GUARD" "$T/wd" \
    send-message-alerts email-stop newsletter-subscription ) > "$T/out" 2>&1
if [ -s "$T/wd/preflight.fatal" ]; then bad "preflight stopped: $(cat "$T/wd/preflight.fatal")"; fi
if grep -qx 'send-message-alerts' "$T/wd/preflight.ok" 2>/dev/null; then ok "preflight: send-message-alerts deploys without the notify domain or the TEST allowlist"; else bad "preflight held send-message-alerts: $(grep '^send-message-alerts' "$T/wd/preflight.excluded" 2>/dev/null)"; fi
if grep -qx 'email-stop' "$T/wd/preflight.ok" 2>/dev/null; then ok "preflight: email-stop (one of the 12 P1832 freed) deploys"; else bad "preflight held email-stop"; fi
if grep -q '^newsletter-subscription: missing secret GHOST_ADMIN_API_KEY' "$T/wd/preflight.excluded" 2>/dev/null; then ok "control: newsletter-subscription is still held on its missing secret"; else bad "control: newsletter-subscription was not held"; fi

# 4. The handler still applies the production gate. Checks 1-3 never read index.ts, so without this
#    the gate could be deleted, every check would stay green, and production alerts would go out from
#    the shared mail domain. Asserted: the gate call, then a 503 within three lines, before createClient.
IDX="$FNS/send-message-alerts/index.ts"
gate="$(awk '/if \(alertDomainMissing\(isProd\)\)/ { g = NR } g && !r && NR <= g + 3 && /, 503\)/ { r = NR }
  /createClient\(SUPABASE_URL/ && !c { c = NR } END { if (g && r && c && r < c) print "ok" }' "$IDX" 2>/dev/null)"
if [ "$gate" = ok ]; then ok "index.ts answers 503 on alertDomainMissing(isProd) before it opens a client"; else bad "index.ts no longer gates the pass on alertDomainMissing(isProd) with a 503 before createClient"; fi

echo ""
echo "P1834: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
