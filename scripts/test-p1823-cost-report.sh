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

run() {
  python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-11 --fixture "$1" --out "$2" "${@:3}" >/dev/null
  local rc=$?; [ "$rc" = 0 ] || bad "report run on $1 exited $rc"
}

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
# Live transcription's user share is never known (shared key), so the total is a floor:
# chat voice 0.05 + ledger 0.08 + calls 0.05 = 0.18; at most adds the whole 1.0 bill = 1.18.
has "$T/full.md" "**At least:** USD 0.1800" "floor adds the attributable parts"
has "$T/full.md" "at least USD 0.1800 / 4 = at least USD 0.0450" "per active user is a floor"
has "$T/full.md" "= USD 1.1800, USD 0.2950 per active user" "upper bound counts the whole shared bill"
hasnt "$T/full.md" "ABOVE" "no 30% flag on a cheap month"

# 2. Expensive month: the 30% flag fires. (P1894: the prices rose to 119 and 83, so the dear fixtures below did too.)
python3 -c "
import json; d=json.load(open('$T/full.json')); d['billing']['keys']['cp-chat-voice-prod']['cost']=140.0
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
has "$T/floor.md" "**At least:** USD 0.1300" "floor sums the parts that were read"
has "$T/floor.md" "at least USD 0.0325" "per-user figure marked as a floor"
hasnt "$T/floor.md" "**At most:**" "no upper bound while calls are unknown"

# 6. A bill missing from billing is UNKNOWN, never zero (review round 1, HIGH).
python3 -c "
import json; d=json.load(open('$T/full.json')); del d['billing']['keys']['cp-chat-voice-prod']
d['billing']['notes']=['No billing row for cp-chat-voice-prod in this invoice month (export not landed, or truly unused): shown as UNKNOWN.']
json.dump(d, open('$T/miss.json','w'))"
run "$T/miss.json" "$T/miss.md" --eur-usd 1.0 --livekit-minutes 100
has "$T/miss.md" "- chat voice transcription (billed): USD UNKNOWN" "missing bill prints UNKNOWN"
has "$T/miss.md" "No billing row for cp-chat-voice-prod" "missing bill is named"
has "$T/miss.md" "**At least:** USD 0.1300" "missing bill not added as zero to a complete total"

# 7. Unpriced voice minutes are marked, not priced at zero (review round 1, MEDIUM).
run "$T/full.json" "$T/norate.md"
has "$T/norate.md" "aaaaaaaa: UNKNOWN (ledger USD 0.0500 plus 10.00 voice min at an UNKNOWN rate)" "voice user without a rate is UNKNOWN, not priced"

# 8. An erased author (owner null) does not crash the report.
python3 -c "
import json; d=json.load(open('$T/full.json')); d['db']['voice'].append({'owner': None, 'n': 1, 'minutes': 2.0})
json.dump(d, open('$T/erased.json','w'))"
run "$T/erased.json" "$T/erased.md" --eur-usd 1.0
has "$T/erased.md" "erased accounts" "erased owners appear as erased accounts"

# 9. Live figures refuse a public repo path (no --fixture means live).
python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-11 --out "$ROOT/docs/p1823-should-not-exist.md" >/dev/null 2>"$T/refuse.err"
rc=$?; [ "$rc" = 2 ] && [ ! -e "$ROOT/docs/p1823-should-not-exist.md" ] && ok "public output path refused" || bad "public output path not refused (exit $rc)"

# 10. Upper bound over 30% raises the could-be-above flag even when the floor is cheap.
python3 -c "
import json; d=json.load(open('$T/full.json')); d['db']['active_users']=1; d['billing']['keys']['cp-batch']['cost']=30.0
json.dump(d, open('$T/hi.json','w'))"
run "$T/hi.json" "$T/hi.md" --eur-usd 1.0 --livekit-minutes 100
has "$T/hi.md" "could be ABOVE the 30% target" "upper bound flag fires"
hasnt "$T/hi.md" "**ABOVE the 30% target**" "floor flag stays quiet on a cheap floor"

# 11. Negative rate refused.
python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-11 --fixture "$T/full.json" --out "$T/n.md" --eur-usd -1 >/dev/null 2>&1
rc=$?; [ "$rc" = 2 ] && ok "negative rate refused" || bad "negative rate exit was $rc"

# 12. NaN rate and unpadded month refused.
python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-11 --fixture "$T/full.json" --out "$T/n.md" --eur-usd nan >/dev/null 2>&1
rc=$?; [ "$rc" = 2 ] && ok "nan rate refused" || bad "nan rate exit was $rc"
python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-9 --fixture "$T/full.json" --out "$T/n.md" >/dev/null 2>&1
rc=$?; [ "$rc" = 2 ] && ok "unpadded month refused" || bad "unpadded month exit was $rc"

# 13. Unpriced voice user whose ledger alone breaches 30% keeps the flag.
python3 -c "
import json; d=json.load(open('$T/full.json')); d['db']['spend'][0]['usd']=30.0
json.dump(d, open('$T/breach.json','w'))"
run "$T/breach.json" "$T/breach.md"
has "$T/breach.md" "the ledger alone is ABOVE 30%" "ledger-only breach flagged for unpriced voice user"

# 14. A fourth user above 30% is listed past the top-3 cap.
python3 -c "
import json; d=json.load(open('$T/full.json'))
d['db']['spend']=[{'owner': f'user000{i}', 'bucket': 'reply', 'n': 1, 'usd': 30.0 + i} for i in range(4)]
json.dump(d, open('$T/four.json','w'))"
run "$T/four.json" "$T/four.md" --eur-usd 1.0
has "$T/four.md" "user0000: USD 30.0000" "fourth breaching user not cut off"

python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-11 --fixture "$T/nope.json" --out "$T/n.md" >/dev/null 2>&1
rc=$?; [ "$rc" = 2 ] && ok "missing fixture exits 2" || bad "missing fixture exit was $rc"
echo '[]' > "$T/arr.json"; python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-11 --fixture "$T/arr.json" --out "$T/n.md" >/dev/null 2>&1
rc=$?; [ "$rc" = 2 ] && ok "non-object fixture exits 2" || bad "non-object fixture exit was $rc"

# 15. P1894: a paying host above their price is named, one just below is not. Yearly pays 83, monthly 119.
# 30 h of calls at 14 people = 1800 x 14 x 0.0005 = 12.60. Microphone minutes x 0.005 are the rest.
python3 - "$T" <<'P'
import json, sys
t = sys.argv[1]; d = json.load(open(f"{t}/full.json"))
host = lambda o, period, mic_min, guided=False: {"owner": o, "period": period, "guided": guided, "meeting_s": 108000, "mic_s": mic_min * 60}
d["db"]["spend"] = []
d["db"]["hosts"] = [
    host("yearover-1", "year", 14100),    # 12.60 + 70.50 = 83.10
    host("yearundr-1", "year", 14060),    # 12.60 + 70.30 = 82.90
    host("montover-1", "month", 21300),   # 12.60 + 106.50 = 119.10
    host("montundr-1", "month", 21260),   # 12.60 + 106.30 = 118.90
    host("guidedst-1", "month", 30000, True)]   # 12.60 + 150.00 = 162.60
json.dump(d, open(f"{t}/hosts.json", "w"))
d["db"]["spend"] = [{"owner": "yearundr-1", "bucket": "reply", "n": 1, "usd": 0.2}]
json.dump(d, open(f"{t}/mirror.json", "w"))
P
run "$T/hosts.json" "$T/hosts.md" --eur-usd 1.0
has "$T/hosts.md" "**ABOVE THEIR PRICE** yearover: USD 83.10 (calls 12.60, transcription 70.50, Mirror 0.00; 30.0 h), pays USD 83 a month (yearly)" "yearly host above 83 is named, from calls and transcription"
has "$T/hosts.md" "**ABOVE THEIR PRICE** montover: USD 119.10" "monthly host above 119 is named"
hasnt "$T/hosts.md" "yearundr" "yearly host just below is not named"
hasnt "$T/hosts.md" "montundr" "monthly host just below is not named"
hasnt "$T/hosts.md" "**ABOVE THEIR PRICE** guidedst" "a Guided start host is not compared"
has "$T/hosts.md" "- guidedst: USD 162.60" "a Guided start host is listed apart"
has "$T/hosts.md" "4 paying hosts checked, 2 above." "the count covers every paying host"
run "$T/mirror.json" "$T/mirror.md" --eur-usd 1.0
has "$T/mirror.md" "**ABOVE THEIR PRICE** yearundr: USD 83.10" "Mirror can tip a host over"
has "$T/none.md" "- UNKNOWN (database not read)" "hosts unknown, not none, without a database"

# 5. Bad month argument exits 2.
python3 "$ROOT/scripts/monthly-cost-report.py" --month 2026-13 --fixture "$T/full.json" --out "$T/x.md" >/dev/null 2>&1
rc=$?; [ "$rc" = 2 ] && ok "bad month exits 2" || bad "bad month exit was $rc"

[ "$fail" = 0 ] && echo "ALL PASS" || echo "SOME FAILED"
exit "$fail"
