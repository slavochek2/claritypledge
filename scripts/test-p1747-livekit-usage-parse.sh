#!/usr/bin/env bash
# P1747: livekit-usage-parse.py against synthetic fixtures (zero real account figures).
# Last block is the gate-7 control: a wrong expectation must register as FAIL.
set -u
cd "$(dirname "$0")/.."
P=scripts/livekit-usage-parse.py
F=scripts/fixtures/p1747
pass=0; fail=0
ok()  { echo "  ok   $1"; pass=$((pass+1)); }
bad() { echo "  FAIL $1"; fail=$((fail+1)); }
TMPF=$(mktemp); trap 'rm -f "$TMPF"' EXIT

expect() {
  local name=$1 wexit=$2 wword=$3 file=$4; shift 4
  local out code word
  if [ "$file" = "-" ]; then out=$(python3 "$P" "$@" 2>&1); else out=$(python3 "$P" "$@" "$file" 2>&1); fi
  code=$?
  word=$(printf '%s\n' "$out" | sed -n 's/^USAGE: \([a-z-]*\).*/\1/p')
  if [ "$code" = "$wexit" ] && [ "$word" = "$wword" ]; then ok "$name"; else bad "$name (exit $code word '$word', want $wexit '$wword')"; fi
  LAST=$out
}
has()   { printf '%s\n' "$LAST" | grep -q -- "$2" && ok "$1" || bad "$1 (missing: $2)"; }
hasnt() { printf '%s\n' "$LAST" | grep -q -- "$2" && bad "$1 (found: $2)" || ok "$1"; }

echo "== core fixtures (synthetic)"
expect "50% minutes / 25% data is ok" 0 ok "$F/usage-under.txt" --today 2026-12-01 --units
has   "minutes row under ok" "ROW WebRTC_Participant_Minutes 2,500 5,000 50 under ok"
has   "data row under ok" "ROW Downstream_Data_Transfer 12.5 50 25 under ok"
has   "units normalized to min and GB" "UNITS WebRTC_Participant_Minutes min min"
has   "data units inherited to both sides" "UNITS Downstream_Data_Transfer GB GB"
has   "peak concurrency shown as INFO" "INFO Peak_Concurrent_Connections 18 100"
has   "upsell line does not flip free plan to paid" "PLAN free"
has   "reset date parsed from page" "RESET 2027-01-01 page"
hasnt "no redirect characters in USAGE line" "USAGE:.*[<>|]"

expect "80% minutes exits 1 problem" 1 problem "$F/usage-80-minutes.txt" --today 2026-12-01
has   "80% minutes is over low" "ROW WebRTC_Participant_Minutes 4,000 5,000 80 over low"
has   "data remains under ok" "ROW Downstream_Data_Transfer 10 50 20 under ok"
has   "USAGE names minutes 80%" "USAGE: problem WebRTC participant minutes 80% of free plan hard cap"

expect "80% downstream data exits 1 problem" 1 problem "$F/usage-80-data.txt" --today 2026-12-01
has   "80% data is over low" "ROW Downstream_Data_Transfer 40 50 80 over low"
has   "calendar-month reset derived when page omits reset" "RESET 2027-01-01 calendar-month"
has   "100% peak concurrency stays INFO and never warns" "INFO Peak_Concurrent_Connections 100 100"
hasnt "peak concurrency not in USAGE problem detail" "USAGE:.*Concurrent"

expect "paid plan >=100% exits 1 low with overage wording" 1 problem "$F/usage-paid-overage.txt" --today 2026-12-01
has   "paid plan detected" "PLAN paid"
has   "paid >=100% severity is low, not high" "ROW WebRTC_Participant_Minutes 165,000 150,000 110 over low"
has   "paid overage wording explicitly says no cut-off" "billed overage, no cut-off"

expect "signed-out login page is not-run (exit 2)" 2 not-run "$F/not-usage.txt" --today 2026-12-01
has   "not-run tells founder where to sign in" "sign in at cloud.livekit.io"

expect "empty input is not-run (exit 2)" 2 not-run - --today 2026-12-01 </dev/null

echo "== threshold boundaries & free 100% high"
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n3,995 / 5,000 minutes\nDownstream data transfer\n10 / 50 GB\n' > "$TMPF"
expect "79.9% stays under 80% threshold" 0 ok "$TMPF" --today 2026-12-01
has   "79.9% row says under ok" "ROW WebRTC_Participant_Minutes 3,995 5,000 79 under ok"

printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n5,000 / 5,000 minutes\nDownstream data transfer\n10 / 50 GB\n' > "$TMPF"
expect "100% free plan exits 1 high" 1 problem "$TMPF" --today 2026-12-01
has   "free 100% severity is high" "ROW WebRTC_Participant_Minutes 5,000 5,000 100 over high"
has   "free 100% detail mentions hard cap failure" "new connections fail"

printf 'Usage and limits\nBuild plan\nWebRTC participant minutes: 1,000 / 5,000 min\nDownstream data transfer: 40,000 MB / 50 GB\nPeak concurrent connections: 100 / 100 participants\n' > "$TMPF"
expect "MB scaled against GB hits 80% inline" 1 problem "$TMPF" --today 2026-12-01 --units
has   "40,000 MB / 50 GB is 80% over low" "ROW Downstream_Data_Transfer 40,000 50 80 over low"
has   "units show MB and GB" "UNITS Downstream_Data_Transfer MB GB"

printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n1,000 / 5,000 minutes\nDownstream data transfer\n10 / 50 GB\nPeak concurrent connections\n100 / 100 participants\n' > "$TMPF"
expect "100% peak concurrency with low metered lines is ok (exit 0)" 0 ok "$TMPF" --today 2026-12-01
has   "peak concurrency still reported" "INFO Peak_Concurrent_Connections 100 100"

echo "== partial reads & wrong pages (Codex spec review H2)"
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n500 / 5,000 minutes\n' > "$TMPF"
expect "partial read (missing data transfer) with low minutes is not-run (exit 2), never ok" 2 not-run "$TMPF" --today 2026-12-01
has   "partial read names missing metric" "missing Downstream data transfer"

printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n4,200 / 5,000 minutes\n' > "$TMPF"
expect "partial read with over-threshold minutes preserves problem (exit 1)" 1 problem "$TMPF" --today 2026-12-01
has   "over-threshold partial read still names missing metric" "missing Downstream data transfer"
has   "over-threshold partial read preserves ROW" "ROW WebRTC_Participant_Minutes 4,200 5,000 84 over low"

printf 'Project Settings\nWebhooks\n1 / 2 active\n' > "$TMPF"
expect "unrelated page with a ratio is not-run (exit 2)" 2 not-run "$TMPF" --today 2026-12-01

printf 'Usage and limits\nBuild plan\nAgent session minutes\n950 / 1,000 minutes\nWebRTC participant minutes\n1,000 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "unrelated LiveKit metrics (Agent session minutes) do not hijack WebRTC minutes" 0 ok "$TMPF" --today 2026-12-01
has   "WebRTC minutes kept at 20%" "ROW WebRTC_Participant_Minutes 1,000 5,000 20 under ok"

echo "== review round 1 regression tests (Codex / GLM / Gemini)"
# Codex #5: ambiguous bare "Data transfer" without "downstream" must NOT satisfy Downstream_Data_Transfer
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n1,000 / 5,000 minutes\nData transfer\n10 / 50 GB\n' > "$TMPF"
expect "ambiguous bare Data transfer does not satisfy Downstream data transfer" 2 not-run "$TMPF" --today 2026-12-01
has   "missing downstream data transfer named" "missing Downstream data transfer"

# Codex #6: invalid warn thresholds fail closed with exit 2 not-run
for bad_thr in NaN inf -5 0 101 abc; do
  LIVEKIT_WARN_PCT="$bad_thr" expect "invalid LIVEKIT_WARN_PCT=$bad_thr exits 2 not-run" 2 not-run "$F/usage-80-minutes.txt" --today 2026-12-01
done
LIVEKIT_WARN_PCT=50 expect "LIVEKIT_WARN_PCT=50 env triggers warning on 50% fixture" 1 problem "$F/usage-under.txt" --today 2026-12-01

# Codex #8: explicit Current plan: Ship beats generic Build plan mention
printf 'Usage and limits\nCurrent plan: Ship\nCompared against Build plan limits\nWebRTC participant minutes\n165,000 / 150,000 minutes\nDownstream data transfer\n40 / 250 GB\n' > "$TMPF"
expect "explicit Current plan: Ship overrides generic Build plan mention" 1 problem "$TMPF" --today 2026-12-01
has   "plan detected as paid" "PLAN paid"
has   "paid overage severity stays low" "ROW WebRTC_Participant_Minutes 165,000 150,000 110 over low"
has   "paid overage wording preserved" "billed overage, no cut-off"

# GLM #11: --plan paid CLI override
expect "--plan paid override flips free fixture to paid" 1 problem "$F/usage-80-minutes.txt" --plan paid --today 2026-12-01
has   "CLI override produces PLAN paid" "PLAN paid"

# GLM #1 / Codex #9: missing file and invalid UTF-8 exit 2 not-run with USAGE line (never exit 1 traceback)
expect "missing input file exits 2 not-run" 2 not-run /tmp/nonexistent-p1747-capture-file.txt --today 2026-12-01
python3 -c "open('$TMPF', 'wb').write(b'\\xff\\xfeinvalid')"
expect "invalid UTF-8 file exits 2 not-run" 2 not-run "$TMPF" --today 2026-12-01

# GLM #6: invalid --today exits 2 with USAGE: not-run on stdout
expect "invalid --today exits 2 with USAGE: not-run" 2 not-run "$F/usage-under.txt" --today not-a-date

# Gemini #5: sign-in page with LiveKit Cloud + concurrent widget fails sentinel and emits no INFO
printf 'Sign in to LiveKit Cloud\nBuild plan\nPeak concurrent connections: 2 / 100 participants\n' > "$TMPF"
expect "sign-in page fails tightened sentinel" 2 not-run "$TMPF" --today 2026-12-01
hasnt "no INFO emitted on sign-in page" "INFO Peak_Concurrent_Connections"

# Gemini #6 + Gemini #7: heading unit suffix (GB) preserved & canonical READING emitted without commas
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n4,000 / 5,000\nDownstream data transfer (GB)\n12.5 / 50\n' > "$TMPF"
expect "heading unit (GB) and minutes default preserved when ratio omits unit" 1 problem "$TMPF" --today 2026-12-01 --units
has   "minutes unit defaulted to min" "UNITS WebRTC_Participant_Minutes min min"
has   "GB unit preserved from heading" "UNITS Downstream_Data_Transfer GB GB"
has   "canonical READING comma-free for minutes" "READING WebRTC_Participant_Minutes 4000"
has   "canonical READING numeric for data" "READING Downstream_Data_Transfer 12.5"

printf 'Usage and limits\nBuild plan\nWebRTC participant minutes: 1,000 / 5,000 min\nDownstream data transfer: 40,000 MB / 50 GB\n' > "$TMPF"
expect "canonical READING converts MB to GB" 1 problem "$TMPF" --today 2026-12-01 --units
has   "40,000 MB canonical READING is 40 GB" "READING Downstream_Data_Transfer 40"

echo "== review round 2 regression tests (Codex / GLM / Gemini)"
# Codex R2 #3: heading (GB) beats numerator MB on "500 MB / 50" (1%, not 1000%)
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n1,000 / 5,000 minutes\nDownstream data transfer (GB)\n500 MB / 50\n' > "$TMPF"
expect "500 MB / 50 under (GB) heading is 1% ok, not 1000% hard cap" 0 ok "$TMPF" --today 2026-12-01 --units
has   "500 MB / 50 GB reads as 1%" "ROW Downstream_Data_Transfer 500 50 1 under ok"
has   "units show MB and GB" "UNITS Downstream_Data_Transfer MB GB"
has   "canonical READING is 0.5 GB" "READING Downstream_Data_Transfer 0.5"

# Codex R2 #2: unlisted sibling heading (Cloud recording minutes) cannot supply WebRTC ratio
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\nCloud recording minutes\n100 / 500 minutes\nDownstream data transfer\n10 / 50 GB\n' > "$TMPF"
expect "missing WebRTC ratio does not borrow unlisted sibling heading ratio" 2 not-run "$TMPF" --today 2026-12-01
has   "missing WebRTC minutes named" "missing WebRTC participant minutes"

# Codex R2 #7: Data transfer (downstream) matches without broken trailing \b
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n1,000 / 5,000 minutes\nData transfer (downstream)\n40 / 50 GB\n' > "$TMPF"
expect "Data transfer (downstream) heading matches and warns at 80%" 1 problem "$TMPF" --today 2026-12-01
has   "downstream 80% row parsed" "ROW Downstream_Data_Transfer 40 50 80 over low"

# Codex R2 #6: explicit past reset date fails closed as stale not-run
printf 'Usage and limits\nBuild plan\nResets 2026-11-01\nWebRTC participant minutes\n500 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "explicit past reset date fails closed as stale not-run" 2 not-run "$TMPF" --today 2026-12-01
has   "stale message names reset date" "stale LiveKit capture"

# Gemini R2 #7: unitless size ratio with no heading unit fails closed (never 0 GB)
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n1,000 / 5,000 minutes\nDownstream data transfer\n12.5 / 50\n' > "$TMPF"
expect "unitless size ratio without heading unit fails closed as not-run" 2 not-run "$TMPF" --today 2026-12-01
has   "missing data transfer named" "missing Downstream data transfer"

# GLM R2 #4: invalid --plan prints USAGE: not-run on stdout and exits 2
expect "invalid --plan exits 2 with USAGE: not-run on stdout" 2 not-run "$F/usage-under.txt" --plan bogus --today 2026-12-01
has   "invalid --plan names bogus on stdout" "invalid --plan bogus"

echo "== review round 3 regression tests (Codex / GLM / Gemini)"
# Codex R3 #1: inline sibling row immediately after empty WebRTC heading is NOT borrowed
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\nAgent session minutes: 10 / 500 minutes\nDownstream data transfer\n10 / 50 GB\n' > "$TMPF"
expect "inline sibling row after empty WebRTC heading is not borrowed" 2 not-run "$TMPF" --today 2026-12-01
has   "missing WebRTC minutes named on inline sibling" "missing WebRTC participant minutes"

# Codex R3 #2 + Gemini R3 #3: yearless past reset date (Resets Nov 1 on 2026-12-01) fails closed as stale
printf 'Usage and limits\nBuild plan\nResets Nov 1\nWebRTC participant minutes\n500 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "yearless past reset date fails closed as stale not-run" 2 not-run "$TMPF" --today 2026-12-01
has   "stale yearless date reported" "stale LiveKit capture (reset date 2026-11-01"

# Yearless upcoming next-month reset across year boundary (Resets Jan 1 on 2026-12-01) still succeeds
printf 'Usage and limits\nBuild plan\nResets Jan 1\nWebRTC participant minutes\n500 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "yearless Jan 1 on Dec 1 resolves to next year ok" 0 ok "$TMPF" --today 2026-12-01
has   "resolved Jan 1 2027" "RESET 2027-01-01 page"

# Codex R3 #3 + Gemini R3 #1: parenthesized unit suffix immediately after minutes label matches
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes(min): 4,500 / 5,000\nDownstream data transfer\n10 / 50 GB\n' > "$TMPF"
expect "WebRTC participant minutes(min): inline row matches and warns at 90%" 1 problem "$TMPF" --today 2026-12-01
has   "90% row parsed" "ROW WebRTC_Participant_Minutes 4,500 5,000 90 over low"

# GLM R3 #1: past-tense "reset on <past date>" prose does not trigger false stale rejection
printf 'Usage and limits\nBuild plan\nPrevious allowance reset on 2026-11-01\nWebRTC participant minutes\n500 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "past-tense reset on prose does not falsely fail as stale" 0 ok "$TMPF" --today 2026-12-01

echo "== review round 4 regression tests (Codex / GLM / Gemini)"
# Codex R4 #1 + GLM R4 #1 + Gemini R4 #3: yearless Dec 1 in Jan (and Jun 1 in Jan) resolves to prior year stale
printf 'Usage and limits\nBuild plan\nResets Dec 1\nWebRTC participant minutes\n500 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "yearless Resets Dec 1 on Jan 1 fails closed as stale (2026-12-01)" 2 not-run "$TMPF" --today 2027-01-01
has   "stale prior-year Dec 1 reported" "stale LiveKit capture (reset date 2026-12-01"

printf 'Usage and limits\nBuild plan\nResets Jun 1\nWebRTC participant minutes\n500 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "yearless Resets Jun 1 on Jan 5 fails closed as stale (2025-06-01)" 2 not-run "$TMPF" --today 2026-01-05
has   "stale prior-year Jun 1 reported" "stale LiveKit capture (reset date 2025-06-01"

# Codex R4 #2 + GLM R4 #2: colon-delimited "Reset: 2026-12-01" still triggers stale guard
printf 'Usage and limits\nBuild plan\nReset: 2026-12-01\nWebRTC participant minutes\n500 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "Reset: 2026-12-01 heading on 2027-01-01 fails closed as stale" 2 not-run "$TMPF" --today 2027-01-01
has   "stale Reset: date reported" "stale LiveKit capture (reset date 2026-12-01"

# Codex R4 #3 + Gemini R4 #1: parenthesized unit (hr) on minutes heading scales bare numerator to minutes
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes(hr): 75 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "WebRTC participant minutes(hr): 75 / 5,000 minutes scales 75 hr to 4500 min (90% problem)" 1 problem "$TMPF" --today 2026-12-01
has   "90% warning from 75 hr" "ROW WebRTC_Participant_Minutes 75 5,000 90 over low"
has   "canonical READING is 4500 min" "READING WebRTC_Participant_Minutes 4500"

# Gemini R4 #2: Total downstream (GB) secondary branch captures heading unit for next-line ratio
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes\n500 / 5,000 minutes\nTotal downstream (GB)\n10 / 50\n' > "$TMPF"
expect "Total downstream (GB) with next-line 10 / 50 parses as 20% ok" 0 ok "$TMPF" --today 2026-12-01 --units
has   "Total downstream (GB) unit preserved" "UNITS Downstream_Data_Transfer GB GB"

# GLM R4 #4: hyphen-attached non-heading rejected while space-hyphen separator accepted
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes-total\n4,500 / 5,000 minutes\nDownstream data transfer\n10 / 50 GB\n' > "$TMPF"
expect "hyphen-attached WebRTC participant minutes-total is rejected" 2 not-run "$TMPF" --today 2026-12-01
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes - 4,500 / 5,000 minutes\nDownstream data transfer\n10 / 50 GB\n' > "$TMPF"
expect "space-hyphen separator WebRTC participant minutes - 4,500 / 5,000 matches" 1 problem "$TMPF" --today 2026-12-01

echo "== live Billing page format (cloud.livekit.io/projects/p_/billing, synthetic fixtures)"
expect "Billing page 50% min / 25% data is ok and ignores Statements section" 0 ok "$F/billing-under.txt" --today 2026-12-01 --units
has   "Billing minutes parsed at 50%" "ROW WebRTC_Participant_Minutes 2,500 5000 50 under ok"
has   "Billing data parsed at 25%" "ROW Downstream_Data_Transfer 12.5 50 25 under ok"
has   "Billing plan detected from CURRENT PLAN block" "PLAN free"
has   "Billing reset derived from December 2026 Usage heading" "RESET 2027-01-01 page"
has   "Billing units emitted" "UNITS Downstream_Data_Transfer GB GB"

expect "Billing two-line layout 80% minutes exits 1 problem" 1 problem "$F/billing-80-minutes.txt" --today 2026-12-01
has   "Billing two-line 80% minutes is over low" "ROW WebRTC_Participant_Minutes 4,000 5000 80 over low"

expect "Billing 80% downstream data exits 1 problem" 1 problem "$F/billing-80-data.txt" --today 2026-12-01
has   "Billing 80% data is over low" "ROW Downstream_Data_Transfer 40 50 80 over low"

expect "Billing paid plan sums Additional overage row into included row (165,000 / 150,000 = 110%)" 1 problem "$F/billing-paid-overage.txt" --today 2026-12-01 --units
has   "Billing paid plan detected" "PLAN paid"
has   "Billing overage summed to 165,000 (110% low)" "ROW WebRTC_Participant_Minutes 165,000 150000 110 over low"
has   "Billing overage canonical READING is 165000" "READING WebRTC_Participant_Minutes 165000"
has   "Billing paid overage wording says no cut-off" "billed overage, no cut-off"

printf 'Billing\nManage your project subscription and view monthly usage.\nCURRENT PLAN\nBuild\nNovember 2026 Usage\nBuild: 5000 incl. WebRTC participant minutes  500 min\nBuild: 50GB incl. Downstream data transfer  5 GB\n' > "$TMPF"
expect "Billing page for prior month (November 2026 Usage on Dec 1) fails closed as stale" 2 not-run "$TMPF" --today 2026-12-01
has   "Billing prior month reports stale reset 2026-12-01" "stale LiveKit capture (reset date 2026-12-01"

# Codex R5 edge cases: unspaced hyphen after parenthesized unit & leap day Feb 29 stale fallback
printf 'Usage and limits\nBuild plan\nWebRTC participant minutes (hr)- 75 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "minutes (hr)- 75 / 5,000 minutes keeps hr unit (90% problem)" 1 problem "$TMPF" --today 2026-12-01
has   "minutes (hr)- scaled to 4500 min" "READING WebRTC_Participant_Minutes 4500"

printf 'Usage and limits\nBuild plan\nResets Feb 29\nWebRTC participant minutes\n500 / 5,000 minutes\nDownstream data transfer\n5 / 50 GB\n' > "$TMPF"
expect "Resets Feb 29 on 2028-01-01 resolves to stale 2024-02-29" 2 not-run "$TMPF" --today 2028-01-01
has   "stale leap day 2024-02-29 reported" "stale LiveKit capture (reset date 2024-02-29"

echo "== P1898: page text that splits an amount over lines (number, unit, price)"
expect "split layout is read and is ok" 0 ok "$F/billing-split.txt" --today 2026-12-22 --units
has   "split minutes row" "ROW WebRTC_Participant_Minutes 1,250 5000 25 under ok"
has   "split data row" "ROW Downstream_Data_Transfer 4 50 8 under ok"
has   "split data unit read from its own line" "UNITS Downstream_Data_Transfer GB GB"

expect "split Additional data row is added to the total" 1 problem "$F/billing-split-additional.txt" --today 2026-12-22
has   "38 plus 6 is 44 of 50" "ROW Downstream_Data_Transfer 44 50 88 over low"
has   "summed data reading" "READING Downstream_Data_Transfer 44"

split() { # minutes-lines data-lines additional-lines, each as printf text
  printf "Billing\nCURRENT PLAN\nBuild\nDecember 2026 Usage\nBuild: 5000 incl. WebRTC participant minutes\n$1\n    \$0.00\nBuild: 50GB incl. Downstream data transfer\n$2\n    \$0.00\nBuild: Additional Downstream data transfer (\$0.00 per GB)\n$3\n    \$0.00\n"
}
split '1,250\nmin' '4' '0\nGB' > "$TMPF"
expect "split data number with no unit is not-run" 2 not-run "$TMPF" --today 2026-12-22
has   "data is named as missing" "missing Downstream data transfer"
split '1,250\nmin' '4\nmin' '0\nGB' > "$TMPF"
expect "a time unit under the data row is not-run" 2 not-run "$TMPF" --today 2026-12-22
has   "the data row is the one missing" "missing Downstream data transfer"
split '75\nhr' '4\nGB' '0\nGB' > "$TMPF"
expect "split minutes in hours are read as hours" 1 problem "$TMPF" --today 2026-12-22
has   "75 hr is 4500 min" "READING WebRTC_Participant_Minutes 4500"
split '75\nGB' '4\nGB' '0\nGB' > "$TMPF"
expect "a data unit under the minutes row is not-run" 2 not-run "$TMPF" --today 2026-12-22
has   "the minutes row is the one missing" "missing WebRTC participant minutes"
# A minutes number is never read without its unit: each of these once read 75 hr as 75 min.
for unit_line in 'hrs.' 'hr    $0.00' '    $0.00'; do
  split "75\n$unit_line" '4\nGB' '0\nGB' > "$TMPF"
  expect "minutes over an unreadable unit line [$unit_line] is not-run" 2 not-run "$TMPF" --today 2026-12-22
  has   "and names the minutes [$unit_line]" "missing WebRTC participant minutes"
done
printf 'Billing\nCURRENT PLAN\nBuild\nDecember 2026 Usage\nBuild: 5000 incl. WebRTC participant minutes  75\nhr\nBuild: 50GB incl. Downstream data transfer  4 GB\n' > "$TMPF"
expect "a number on the row line takes the unit below it" 1 problem "$TMPF" --today 2026-12-22
has   "75 on the row line with hr below is 4500 min" "READING WebRTC_Participant_Minutes 4500"
printf 'Billing\nCURRENT PLAN\nBuild\nDecember 2026 Usage\nBuild: 5000 incl. WebRTC participant minutes  75\nBuild: 50GB incl. Downstream data transfer  4 GB\n' > "$TMPF"
expect "a minutes number with no unit anywhere is not-run" 2 not-run "$TMPF" --today 2026-12-22
printf 'Billing\nCURRENT PLAN\nBuild\nDecember 2026 Usage\nBuild: 5000 incl. WebRTC participant minutes  100 min\nBuild: Additional WebRTC participant minutes ($0.004 per min)  90\nBuild: 50GB incl. Downstream data transfer\n4\n    $0.00\n' > "$TMPF"
expect "unreadable Additional minutes row is not-run" 2 not-run "$TMPF" --today 2026-12-22
has   "names the minutes row" "unreadable Additional WebRTC participant minutes"
has   "also names the metric that is missing" "missing Downstream data transfer"
hasnt "one page is not called a shared total" "shared total"
split '1,250\nmin' '4\nGB' '45' > "$TMPF"
expect "Additional data row with no unit is not-run, never ok" 2 not-run "$TMPF" --today 2026-12-22
has   "the unread row is named" "unreadable Additional Downstream data transfer"
hasnt "no figures printed for an unknown total, so no card can show them as fine" "^ROW \|^READING \|^UNITS "
split '1,250\nmin' '41\nGB' '45' > "$TMPF"
expect "the same is a problem when the included part is already over" 1 problem "$TMPF" --today 2026-12-22
has   "says the total may be higher" "the real total is higher or equal"

echo "== several free projects share one allowance: pages are added up, and a gap is never ok"
page() { printf 'Billing\nCURRENT PLAN\n%s\nDecember 2026 Usage\n%s: %s incl. WebRTC participant minutes  %s min\n%s: 50GB incl. Downstream data transfer  %s GB\n' "$1" "$1" "$2" "$3" "$1" "$4"; }
LK=$(mktemp -d); trap 'rm -f "$TMPF"; rm -rf "$LK"' EXIT
A=$LK/p_aaa.txt; B=$LK/p_bbb.txt
two() { # name exit word [options]
  local name=$1 wexit=$2 wword=$3 code word; shift 3
  LAST=$(python3 "$P" --units --today 2026-12-18 --dir "$LK" --expect 2 "$@" 2>&1); code=$?
  word=$(printf '%s\n' "$LAST" | sed -n 's/^USAGE: \([a-z-]*\).*/\1/p')
  if [ "$code" = "$wexit" ] && [ "$word" = "$wword" ]; then ok "$name"; else bad "$name (exit $code word '$word', want $wexit '$wword')"; fi
}
page Build 5000 2,000 2 > "$A"; page Build 5000 500 1 > "$B"
two "two projects under the allowance are ok" 0 ok
has "minutes added up" "ROW WebRTC_Participant_Minutes 2,500 5000 50 under ok"
has "data added up" "ROW Downstream_Data_Transfer 3 50 6 under ok"
has "summed reading" "READING WebRTC_Participant_Minutes 2500"
two "--plan paid is honoured for every page" 2 not-run --plan paid
two "a wrong project count is not-run" 2 not-run --expect 3
two "a placeholder count is not-run" 2 not-run --expect "number"
two "a count of zero is not-run" 2 not-run --expect 0
cp "$B" "$LK/2.txt"
two "a file not named by its project id is not-run" 2 not-run
rm "$LK/2.txt"; cp "$B" "$LK/p_ccc.TXT"
two "a page saved under another extension is not-run" 2 not-run
rm "$LK/p_ccc.TXT"
page Build 5000 2,500 2 > "$A"; page Build 5000 1,600 1 > "$B"
two "each project under 80% but the sum over it is a problem" 1 problem
has "sum judged at 82%" "ROW WebRTC_Participant_Minutes 4,100 5000 82 over low"
page Build 5000 2,000 2 > "$A"; cp "$A" "$B"
two "the same page under two ids is not-run" 2 not-run
echo "1 notification " >> "$B"
two "the same figures under two ids are not-run even when the text differs" 2 not-run
page Build 5000 0 0 > "$A"; cp "$A" "$B"
two "two unused projects may look alike" 0 ok
rm "$B"
two "a project that was never read is not-run, even when the other is unused" 2 not-run
page Build 5000 2,000 2 > "$A"; echo "Sign in" > "$B"
two "a page that did not load is not-run" 2 not-run
page Ship 150000 2,000 2 > "$B"
two "a paid project is not-run" 2 not-run
page Build 6000 500 1 > "$B"
two "different allowances are not-run" 2 not-run
page Build 5000 500 1 | sed 's/December/November/' > "$B"
two "a page from last month is not-run" 2 not-run
page Build 5000 500 1 | grep -v Downstream > "$B"
two "a page missing one figure is not-run" 2 not-run
page Build 5000 5,000 2 > "$A"; echo "Sign in" > "$B"
two "one project already at the cap is a problem although the other did not load" 1 problem
has "severity stays high" "ROW WebRTC_Participant_Minutes 5,000 5000 100 over high"
has "the unread project is named" "p_bbb did not load"
hasnt "redirect-safe" "USAGE:.*[<>|]"
rm "$B"
two "the same when the other was never read" 1 problem
rm "$A"
two "no pages at all is not-run" 2 not-run
cp "$F/billing-split.txt" "$A"; sed 's/^4$/7/' "$F/billing-split.txt" > "$B"
two "two split pages are added up" 0 ok
has "split data added up" "ROW Downstream_Data_Transfer 11 50 22 under ok"
sed -e 's/^4$/7/' -e 's/^0$/45/' "$F/billing-split.txt" | sed '/^45$/{n;d;}' > "$B"
two "one page with an unreadable Additional row makes the total not-run" 2 not-run
has "that project and row are named" "p_bbb has an unreadable Additional Downstream"
hasnt "no summed figures printed for an unknown total" "^ROW \|^READING \|^UNITS "
sed 's/^0$/45/' "$F/billing-split.txt" | sed '/^45$/{n;d;}' > "$B"
two "the same when its readable figures match another project" 2 not-run
has "the unreadable row is still named" "p_bbb has an unreadable Additional Downstream"
sed 's/^4$/38/' "$F/billing-split.txt" > "$A"; sed -e 's/^4$/7/' -e 's/^0$/45/' "$F/billing-split.txt" | sed '/^45$/{n;d;}' > "$B"
two "an unreadable row is still a problem when the sum is already over" 1 problem
has "the sum is judged" "ROW Downstream_Data_Transfer 45 50 90 over low"
has "and it says the total may be higher" "the real total is higher or equal: the page of p_bbb has an unreadable"

echo "== gate 7 control: wrong expectation must register as FAIL"
before=$fail
expect "CONTROL (expects ok on 80% minutes fixture)" 0 ok "$F/usage-80-minutes.txt" --today 2026-12-01 >/dev/null
if [ "$fail" = "$((before+1))" ]; then fail=$before; pass=$((pass+1)); echo "  ok   control failed as it must"; else echo "  FAIL control did not fail"; fail=$((fail+1)); fi

echo; echo "== $pass passed, $fail failed =="
[ "$fail" = 0 ]
