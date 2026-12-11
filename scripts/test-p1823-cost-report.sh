#!/usr/bin/env bash
# test-p1823-cost-report.sh — P1823. Hermetic: fixtures replace every network read.
# Proves the arithmetic, the 30% flag firing AND staying quiet, and that an unread source prints
# UNKNOWN and is named, never zero. Status lines use ':' only (shell-safety.md).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail=0
ok()  { echo "PASS: $1"; }
bad() { echo "FAIL: $1"; fail=1; }
has() { grep -qF -- "$2" "$1" && ok "$3" || bad "$3 (missing: $2)"; }
hasnt() { grep -qF -- "$2" "$1" && bad "$3 (found: $2)" || ok "$3"; }

run() { python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-11 --fixture "$1" --out "$2" "${@:3}" >/dev/null; }

# 1. Full data, cheap month: arithmetic and no flag.
cat > "$T/full.json" <<'J'
{"db": {"active_users": 4,
  "spend": [{"owner": "aaaaaaaa-1", "bucket": "reply", "n": 10, "usd": 0.05},
            {"owner": "bbbbbbbb-2", "bucket": "canvas", "n": 2, "usd": 0.03}],
  "voice": [{"owner": "aaaaaaaa-1", "n": 3, "minutes": 10.0}]},
 "billing": {"missing": [], "keys": {"cp-chat-voice-prod": {"cost": 0.05, "currency": "EUR"},
   "cp-batch": {"cost": 1.0, "currency": "EUR"}, "cp-mirror": {"cost": 0.04, "currency": "EUR"},
   "cp-canvas-prod": {"cost": 0.03, "currency": "EUR"}}}}
J
run "$T/full.json" "$T/full.md" --eur-usd 1.0 --livekit-minutes 100 --livekit-source fixture
has "$T/full.md" "EUR 0.0500 / 10.00 min = EUR 0.0050" "measured transcription rate shows its arithmetic"
has "$T/full.md" "10 settled, USD 0.0500 total, USD 0.0050 each" "reply unit cost"
has "$T/full.md" "100 x USD 0.0005 = USD 0.0500" "calls priced at the Ship rate"
# total = transcription (0.05+1.0) + ledger 0.08 + calls 0.05 = 1.18; per user 1.18/4 = 0.295
has "$T/full.md" "= USD 1.1800" "total adds every part"
has "$T/full.md" "USD 1.1800 / 4 = USD 0.2950" "per active user"
hasnt "$T/full.md" "ABOVE" "no 30% flag on a cheap month"
hasnt "$T/full.md" "at least" "complete month is not a floor"

# 2. Expensive month: the 30% flag fires.
python3 -c "
import json; d=json.load(open('$T/full.json')); d['billing']['keys']['cp-batch']['cost']=40.0
json.dump(d, open('$T/dear.json','w'))"
run "$T/dear.json" "$T/dear.md" --eur-usd 1.0 --livekit-minutes 100
has "$T/dear.md" "ABOVE the 30% target" "30% flag fires when per-user cost exceeds it"

# 3. Unread sources: UNKNOWN and named, never zero.
echo '{"db": null, "billing": null, "errors": ["Database not read: fixture outage"]}' > "$T/none.json"
run "$T/none.json" "$T/none.md"
has "$T/none.md" "Database not read: fixture outage" "an unread database is named"
has "$T/none.md" "LiveKit participant minutes were not read" "absent calls are named"
has "$T/none.md" "No EUR to USD rate given" "absent rate is named"
has "$T/none.md" "**Active users:** UNKNOWN" "active users unknown, not zero"
hasnt "$T/none.md" "USD 0.0000 /" "no zero total stands in for unknown"

# 4. Calls unknown, rest read: a labelled floor.
run "$T/full.json" "$T/floor.md" --eur-usd 1.0
has "$T/floor.md" "**At least:** USD 1.1300" "floor sums the parts that were read"
has "$T/floor.md" "at least USD 0.2825" "per-user figure marked as a floor"

# 5. Bad month argument exits 2.
python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-13 --fixture "$T/full.json" --out "$T/x.md" >/dev/null 2>&1
rc=$?; [ "$rc" = 2 ] && ok "bad month exits 2" || bad "bad month exit was $rc"

[ "$fail" = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
exit "$fail"
