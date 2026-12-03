#!/usr/bin/env bash
#
# test-p1763-open-reports.sh — hermetic test of scripts/check-open-reports.sh.
# The network is a stub `curl` earlier on PATH; no request leaves the machine.
# Covers: zero open, one open, overdue, unreadable (curl fails), malformed replies, a role that
# cannot see all rows, and a missing credential. Failure cases must exit 2 and never print a count.
#
# Also asserts that nothing but the two numbers is printed, and that stdout holds no `>`, `<` or `|`.

set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/check-open-reports.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
: > "$TMP/empty.env"

# Stub curl: swallows stdin, prints STUB_BODY, exits STUB_RC.
printf '%s\n' '#!/usr/bin/env bash' 'cat >/dev/null' 'printf "%s" "${STUB_BODY:-}"' 'exit "${STUB_RC:-0}"' > "$TMP/bin/curl"
chmod +x "$TMP/bin/curl"

pass=0; fail=0
run() { # name expected_rc expected_stdout body curl_rc [token]
  local name="$1" want_rc="$2" want_out="$3" body="$4" crc="$5" token="${6-tok}"
  local out rc
  out="$(PATH="$TMP/bin:$PATH" REPORTS_ENV_FILE="$TMP/empty.env" SUPABASE_READONLY_TOKEN="$token" \
         STUB_BODY="$body" STUB_RC="$crc" "$SCRIPT" 2>/dev/null)"
  rc=$?
  if [ "$rc" = "$want_rc" ] && [ "$out" = "$want_out" ]; then
    echo "PASS $name: exit=$rc stdout=[$out]"; pass=$((pass+1))
  else
    echo "FAIL $name: exit=$rc (want $want_rc) stdout=[$out] (want [$want_out])"; fail=$((fail+1))
  fi
  case "$out" in *'>'*|*'<'*|*'|'*) echo "FAIL $name: redirect token in stdout"; fail=$((fail+1)) ;; esac
}

run zero            0 'open_reports=0 oldest_days_left=none' '[{"bypass":true,"open_reports":0,"oldest_age_days":null}]' 0
run one_fresh       1 'open_reports=1 oldest_days_left=7'    '[{"bypass":true,"open_reports":1,"oldest_age_days":0}]' 0
run three_day_three 1 'open_reports=3 oldest_days_left=4'    '[{"bypass":true,"open_reports":3,"oldest_age_days":3}]' 0
run last_day        1 'open_reports=2 oldest_days_left=0'    '[{"bypass":true,"open_reports":2,"oldest_age_days":7}]' 0
run overdue         1 'open_reports=1 oldest_days_left=-3'   '[{"bypass":true,"open_reports":1,"oldest_age_days":10}]' 0

E='open_reports_error='
run unreadable_curl_fails  2 "${E}readonly_query_failed"          '' 22
run empty_reply            2 "${E}unparseable_api_response"       '' 0
run not_json               2 "${E}unparseable_api_response"       'Bad Gateway' 0
run empty_array            2 "${E}unparseable_api_response"       '[]' 0
run two_rows               2 "${E}unparseable_api_response"       '[{"bypass":true,"open_reports":0,"oldest_age_days":null},{"bypass":true,"open_reports":0,"oldest_age_days":null}]' 0
run error_object           2 "${E}unparseable_api_response"       '{"message":"permission denied for table reports"}' 0
run count_is_string        2 "${E}unparseable_api_response"       '[{"bypass":true,"open_reports":"1","oldest_age_days":0}]' 0
run count_missing          2 "${E}unparseable_api_response"       '[{"bypass":true,"oldest_age_days":0}]' 0
run count_negative         2 "${E}unparseable_api_response"       '[{"bypass":true,"open_reports":-1,"oldest_age_days":0}]' 0
run open_but_no_age        2 "${E}unparseable_api_response"       '[{"bypass":true,"open_reports":2,"oldest_age_days":null}]' 0
run bypass_missing         2 "${E}unparseable_api_response"       '[{"open_reports":0,"oldest_age_days":null}]' 0
run role_cannot_see_rows   2 "${E}readonly_role_cannot_see_all_rows" '[{"bypass":false,"open_reports":0,"oldest_age_days":null}]' 0
run missing_credential     2 "${E}missing_credential"             '[{"bypass":true,"open_reports":0,"oldest_age_days":null}]' 0 ''

# --- The workflow's email step, run from the real file with a stub check and a stub sender. ---
WF="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.github/workflows/open-reports.yml"
wf="$(mktemp -d)"
mkdir -p "$wf/scripts" "$wf/bin"
awk '/^        run: \|$/ {on=1; next} on && /^      [^ ]/ {exit} on {sub(/^          /, ""); print}' "$WF" > "$wf/step.sh"
printf '#!/bin/bash\nprintf "%%s\\n" "$FAKE_LINE"\nexit "$FAKE_RC"\n' > "$wf/scripts/check-open-reports.sh"
printf '#!/bin/bash\nshift\nexec "$@"\n' > "$wf/bin/timeout"
printf '#!/bin/bash\nprintf "%%s\\n%%s\\n" "$REPORT_SUBJECT" "$REPORT_BODY" > "$WF_DIR/mail"\nexit "$FAKE_SEND"\n' > "$wf/bin/node"
chmod +x "$wf/scripts/check-open-reports.sh" "$wf/bin/timeout" "$wf/bin/node"

step() { # name want_rc want_reason want_mail(yes/no) line check_rc send_rc
  local rc=0 log reason mail=no
  rm -f "$wf/mail"; : > "$wf/out"
  log="$(cd "$wf" && PATH="$wf/bin:$PATH" WF_DIR="$wf" GITHUB_OUTPUT="$wf/out" FAKE_LINE="$5" FAKE_RC="$6" FAKE_SEND="$7" bash -e step.sh 2>&1)" || rc=$?
  reason="$(sed -n 's/^reason=//p' "$wf/out")"
  [ -f "$wf/mail" ] && mail=yes
  if [ "$rc" = "$2" ] && [ "$reason" = "$3" ] && [ "$mail" = "$4" ] && [ -z "$log" ] && ! grep -qE '[0-9]' "$wf/out"; then
    echo "PASS step $1: exit=$rc"; pass=$((pass+1))
  else
    echo "FAIL step $1: exit=$rc (want $2) reason=[$reason] mail=$mail log=[$log]"; fail=$((fail+1))
  fi
}
step none_open    0 ''                 no  'open_reports=0 oldest_days_left=none' 0 0
step overdue      0 ''                 yes 'open_reports=2 oldest_days_left=-3'   1 0
if [ "$(cat "$wf/mail")" = "$(printf 'Reports waiting for a decision\nOpen reports: 2\nWhole days left (of 7) on the oldest: -3\nA negative number means it is overdue.\nRead them on the admin page. This email carries no content on purpose.')" ]; then
  echo "PASS step mail text"; pass=$((pass+1))
else
  echo "FAIL step mail text: [$(cat "$wf/mail")]"; fail=$((fail+1))
fi
step send_fails   3 email_send_failed  yes 'open_reports=2 oldest_days_left=4'    1 1
step bad_numbers  2 unexpected_output  no  'open_reports=1-1 oldest_days_left=--5' 1 0
step lone_dash    2 unexpected_output  no  'open_reports=1 oldest_days_left=-'    1 0
step cannot_read  2 missing_credential no  'open_reports_error=missing_credential' 2 0
step odd_reason   2 no_reason_code     no  'open_reports_error=x 7 people'        2 0
rm -rf "$wf"

echo "passed=$pass failed=$fail"
[ "$fail" -eq 0 ]
