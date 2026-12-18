#!/usr/bin/env bash
# Canary for P1885: the promote to main waits on Vercel's build of the same commit.
#
# Vercel reports its build as a COMMIT STATUS (context `Vercel`), never a check-run. Before
# P1885 the waiter read only check-runs, so a status-only context could never be satisfied
# (a green build timed out) and a red build was never seen. On 2026-12-18 push-docs promoted
# a SHA whose staging build Vercel had already reported red 25 minutes earlier.
#
# Cases (every red paired with a green, epistemic gate 7c):
#   - success / pending / failure / error / absent, status only
#   - an OLD success (before the push epoch) still counts; an OLD red/pending reads stale
#   - a status never satisfies a context outside the allowlist (RC_STATUS_CONTEXTS, default Vercel)
#   - a check-run and a status with the same name: the check-run decides
#   - the poll loop: red refuses, pending then success promotes, absent then success promotes
#   - CONTROL: RC_LIB=<path to the pre-P1885 lib> makes the success case time out
#     (run: RC_LIB=/tmp/old-lib.sh scripts/test-p1885-vercel-status-gate.sh; expect failures)

. "$(dirname "${BASH_SOURCE[0]}")/lib/scrub-git-env.sh" || exit 1
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$REPO_ROOT/scripts/lib-datetime.sh"
source "${RC_LIB:-$REPO_ROOT/scripts/lib-required-checks.sh}"

PASS=0
FAIL=0
STUB_DIR="$(mktemp -d)"
trap 'rm -rf "$STUB_DIR"' EXIT
export PATH="$STUB_DIR:$PATH"

ok()  { PASS=$((PASS+1)); echo "  ✅ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ❌ $1"; }
check() { if [[ "$3" == "$2" ]]; then ok "$1"; else bad "$1 — expected '$2', got '$3'"; fi; }

SHA=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
NOW=$(date +%s)
iso() { date -u -r "$1" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d "@$1" +%Y-%m-%dT%H:%M:%SZ; }
FRESH="$(iso "$NOW")"
OLD="$(iso "$((NOW-9000))")"
AFTER="$(iso "$((NOW+60))")"   # a status posted after this push (same-second reds count as old)

# gh stub. check-runs: filtered by the check_name query parameter, newest wins (as the real
# endpoint plus the library's --jq). status: the combined endpoint's JSON, from STATUS_JSON.
# A file of states (STATUS_SEQ_FILE) makes successive status reads return successive states,
# to drive the poll loop through pending -> success.
cat > "$STUB_DIR/gh" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *check-runs*)
    name=""; prev=""
    for a in "$@"; do
      case "$prev" in -f) case "$a" in check_name=*) name="${a#check_name=}";; esac;; esac
      prev="$a"
    done
    printf '%s' "${CHECK_RUNS_JSON:-[]}" | CR_NAME="$name" python3 -c '
import sys, json, os
runs = json.load(sys.stdin)
m = [r for r in runs if r.get("name") == os.environ["CR_NAME"]]
m.sort(key=lambda r: r.get("started_at") or "")
print(json.dumps(m[-1]) if m else "null")
'
    ;;
  *"/status"\ *|*"/status")
    if [[ -n "${STATUS_SEQ_FILE:-}" ]]; then
      st="$(head -1 "$STATUS_SEQ_FILE")"
      [[ "$(wc -l < "$STATUS_SEQ_FILE")" -gt 1 ]] && sed -i.bak 1d "$STATUS_SEQ_FILE"
      if [[ "$st" == "none" ]]; then echo '{"state":"pending","statuses":[]}'; exit 0; fi
      printf '{"state":"%s","statuses":[{"context":"Vercel","state":"%s","created_at":"%s","updated_at":"%s"}]}\n' "$st" "$st" "${STATUS_AT:-x}" "${STATUS_AT:-x}"
    else
      printf '%s\n' "${STATUS_JSON:-{\"statuses\":[]\}}"
    fi
    ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$STUB_DIR/gh"

status_json() { # status_json <state> <created_at> [context]
  export STATUS_JSON="{\"state\":\"$1\",\"statuses\":[{\"context\":\"${3:-Vercel}\",\"state\":\"$1\",\"created_at\":\"$2\",\"updated_at\":\"$2\"},{\"context\":\"Other\",\"state\":\"failure\",\"created_at\":\"$2\",\"updated_at\":\"$2\"}]}"
}
export CHECK_RUNS_JSON='[]'

echo "P1885 canary — Vercel commit status as a required check"
echo
echo "── Part 1: one status-only context ──"
status_json success "$AFTER"
check "status success → success" "success" "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json pending "$AFTER"
check "status pending → pending" "pending" "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json failure "$AFTER"
check "status failure → failure" "failure" "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json error "$AFTER"
check "status error → error"     "error"   "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json success "$AFTER" Netlify
check "no status of that context → absent" "absent" "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json success "$OLD"
check "old success before the push still counts" "success" \
  "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json failure "$OLD"
check "old failure before the push reads stale (a retry is not refused)" "stale" \
  "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json failure "$(iso "$((NOW-30))")"
check "a red from 30 s before this push reads stale (quick retry)" "stale" \
  "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json failure "$(iso "$NOW")"
check "a red from the same second as this push reads stale" "stale" \
  "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json failure "$(iso "$((NOW+60))")"
check "a red posted after this push refuses" "failure" \
  "$(evaluate_check_context "$SHA" Vercel "$NOW")"
status_json success "$AFTER" audit-privacy
check "a status never satisfies a non-allowlisted context" "absent" \
  "$(evaluate_check_context "$SHA" audit-privacy "$NOW")"

echo
echo "── Part 2: a check-run of the same name decides ──"
export CHECK_RUNS_JSON="[{\"name\":\"Vercel\",\"status\":\"completed\",\"conclusion\":\"failure\",\"head_sha\":\"$SHA\",\"started_at\":\"$FRESH\"}]"
status_json success "$AFTER"
check "check-run failure beats status success" "failure" "$(evaluate_check_context "$SHA" Vercel "$NOW")"
export CHECK_RUNS_JSON='[]'

echo
echo "── Part 3: the poll loop ──"
export RC_SLEEP_CMD=:
GREEN_AP="[{\"name\":\"audit-privacy\",\"status\":\"completed\",\"conclusion\":\"success\",\"head_sha\":\"$SHA\",\"started_at\":\"$FRESH\"}]"
export CHECK_RUNS_JSON="$GREEN_AP"

status_json failure "$AFTER"
wait_for_required_checks "$SHA" "$NOW" 40 10 audit-privacy Vercel >/dev/null 2>&1; rc=$?
check "red Vercel refuses" "2" "$rc"
check "red Vercel is named" "Vercel" "${RC_FAILED_CONTEXT:-}"

status_json success "$AFTER"
wait_for_required_checks "$SHA" "$NOW" 40 10 audit-privacy Vercel >/dev/null 2>&1; rc=$?
check "green Vercel + green check-run promotes" "0" "$rc"

SEQ="$STUB_DIR/seq"; export STATUS_AT="$AFTER"
printf 'pending\npending\nsuccess\n' > "$SEQ"; export STATUS_SEQ_FILE="$SEQ"
wait_for_required_checks "$SHA" "$NOW" 100 10 Vercel >/dev/null 2>&1; rc=$?
check "pending then success waits, then promotes" "0" "$rc"

printf 'none\nnone\nsuccess\n' > "$SEQ"
wait_for_required_checks "$SHA" "$NOW" 100 10 Vercel >/dev/null 2>&1; rc=$?
check "absent then success waits, then promotes" "0" "$rc"

export STATUS_AT="$OLD"; printf 'failure\nfailure\n' > "$SEQ"
wait_for_required_checks "$SHA" "$NOW" 20 10 Vercel >/dev/null 2>&1; rc=$?
check "old red only: holds, never refuses at once" "1" "$rc"
export STATUS_AT="$AFTER"

printf 'none\n' > "$SEQ"
wait_for_required_checks "$SHA" "$NOW" 30 10 Vercel >/dev/null 2>&1; rc=$?
check "never reported → does not promote" "1" "$rc"
unset STATUS_SEQ_FILE

echo
echo "P1885: $PASS passed, $FAIL failed"
(( FAIL == 0 ))
