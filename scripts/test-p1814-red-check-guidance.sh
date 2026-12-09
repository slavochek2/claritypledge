#!/usr/bin/env bash
# Canary for P1814: a RED required check during push-docs / ship-to-prod must say what to do next.
#
#   (a) unit-test red, gh returns a failed log in GitHub's REAL shape: job, step and timestamp prefix, CRLF,
#       and colour codes as the literal two characters '^[' (what `gh run view --log-failed` prints; real
#       ESC bytes are covered too). Names print, scrubbed of shell tokens, deduped, capped at 10.
#   (b) a non-unit check red (audit-privacy): gh is never called.
#   (c) the lookup cannot finish (gh fails, a bad run id, the log read fails, gh hangs while ignoring
#       SIGALRM as the real Go binary does): fallback commands, return 0, and the time bound holds.
#   (d) which run is read: the stub applies the helper's real --jq filter with jq to a run list. Only the
#       NEWEST run counts, and only when red: newest still running or skipped gives no names.
#   (e) wording: push-docs says "without --resume"; ship-to-prod names its P-number and no --resume.
#   (f) more than 10 failures, a log past the pipe buffer, under set -euo pipefail: 10 names, return 0.
#   (g) behaviour of the two red-check blocks, extracted from scripts/git-ops.sh and executed with stubs:
#       exit 1 via die, push-docs removes its run state, nothing runs `git push`, guidance printed.
#
# P1814_ROOT (optional) points at another tree holding scripts/ (used to prove this canary fails
# against earlier versions of the code).
# Output contract: no '>', '<' or '|' tokens in this script's own lines (.claude/rules/shell-safety.md).

. "$(dirname "${BASH_SOURCE[0]}")/lib/scrub-git-env.sh" || exit 1
set -uo pipefail

REPO_ROOT="${P1814_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
LIB="$REPO_ROOT/scripts/lib-required-checks.sh"
G="$REPO_ROOT/scripts/git-ops.sh"
source "$REPO_ROOT/scripts/lib-datetime.sh"
source "$LIB"

PASS=0
FAIL=0
STUB_DIR="$(mktemp -d)"
trap 'rm -rf "$STUB_DIR"' EXIT
export PATH="$STUB_DIR:$PATH"
export GH_CALLS="$STUB_DIR/gh-calls.log" GIT_CALLS="$STUB_DIR/git-calls.log"

ok()  { PASS=$((PASS+1)); echo "  ok: $1"; }
bad() { FAIL=$((FAIL+1)); echo "  FAIL: $1"; }
# The needle is not echoed on failure: some needles are the very tokens this script must not print.
has()   { case "$3" in *"$2"*) ok "$1" ;; *) bad "$1 (expected text missing)" ;; esac; }
hasnt() { case "$3" in *"$2"*) bad "$1 (forbidden text present)" ;; *) ok "$1" ;; esac; }
show()  { printf '%s\n' "$1" | sed 's/^/      : /'; }

if ! command -v jq >/dev/null 2>&1; then
  echo "  FAIL: jq is required by this canary (it applies the helper's real --jq filter)"; exit 1
fi

# gh stub. STUB_MODE: ok | fail | hang | badid | viewfail | many. STUB_RUNS: the JSON run list
# `gh run list` returns, newest first; the helper's own --jq expression is applied to it with jq.
cat > "$STUB_DIR/gh" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$GH_CALLS"
case "${STUB_MODE:-ok}" in
  fail) exit 1 ;;
  hang) trap '' ALRM; exec sleep 61.814 ;;   # ignores SIGALRM, like the real gh (a Go binary)
esac
if [[ "${1:-} ${2:-}" == "run list" ]]; then
  [[ "${STUB_MODE:-ok}" == "badid" ]] && { echo "not-a-number"; exit 0; }
  q=""; prev=""
  for a in "$@"; do [[ "$prev" == "--jq" ]] && q="$a"; prev="$a"; done
  printf '%s' "${STUB_RUNS:-[]}" | jq -r "$q"
  exit $?
fi
if [[ "${1:-} ${2:-}" == "run view" ]]; then
  [[ "${STUB_MODE:-ok}" == "viewfail" ]] && exit 1
  if [[ "${STUB_MODE:-ok}" == "many" ]]; then
    for i in $(seq 1 1500); do
      printf 'test\tUnit tests\t2026-12-09T08:04:14Z ^[[41m^[[1m FAIL ^[[22m^[[49m src/tests/t%04d.test.ts^[[2m > ^[[22mcase %d with some padding to fill the pipe buffer\r\n' "$i" "$i"
    done
    exit 0
  fi
  printf 'test\tUnit tests\t2026-12-09T08:04:14.1Z ^[[32m✓^[[39m src/tests/fine.test.ts (5 tests)\r\n'
  printf 'test\tUnit tests\t2026-12-09T08:04:14.2Z ^[[41m^[[1m FAIL ^[[22m^[[49m src/tests/p1512-chat-ui.test.tsx^[[2m > ^[[22mconversation^[[2m > ^[[22mP1554: jump down\r\n'
  printf 'test\tUnit tests\t2026-12-09T08:04:14.3Z ^[[41m^[[1m FAIL ^[[22m^[[49m src/tests/p1512-chat-ui.test.tsx^[[2m > ^[[22mconversation^[[2m > ^[[22mP1554: jump down\r\n'
  printf 'test\tUnit tests\t2026-12-09T08:04:14.4Z  \033[31mFAIL\033[39m  src/tests/p1631-other.test.tsx > edit <b> stays; then $x & `y`\r\n'
  printf 'test\tUnit tests\t2026-12-09T08:04:14.5Z  FAIL  tools/kanban/board.test.ts > opens\r\n'
  printf 'test\tUnit tests\t2026-12-09T08:04:14.6Z  FAIL  src/tests/broken-import.test.ts\r\n'
  printf 'test\tUnit tests\t2026-12-09T08:04:14.7Z FAIL  : network down : https://example.test/x.png\r\n'
  exit 0
fi
exit 0
STUB
chmod +x "$STUB_DIR/gh"

# git stub, so an executed red block can never reach a real remote; every call is logged.
cat > "$STUB_DIR/git" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$GIT_CALLS"
exit 0
STUB
chmod +x "$STUB_DIR/git"

SHA=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
BRANCH="staging/doc-bbbbbbbbb"
RUNS_RED='[{"databaseId":424242,"conclusion":"failure"},{"databaseId":111,"conclusion":"success"}]'

run_helper() { # run_helper MODE CONTEXT COMMAND RESUME(yes or no); sets OUT, RC, ELAPSED
  : > "$GH_CALLS"
  export STUB_MODE="$1" RED_CHECK_GH_BOUND=2 STUB_RUNS="${STUB_RUNS_OVERRIDE:-$RUNS_RED}"
  RC_FAILED_CONTEXT="$2"; RC_FAILED_CONCLUSION="failure"
  local t0=$SECONDS
  OUT="$(print_red_check_guidance "$3" "$SHA" "$BRANCH" "$4" 2>&1)"
  RC=$?
  ELAPSED=$((SECONDS - t0))
}

if ! declare -F print_red_check_guidance >/dev/null; then
  bad "print_red_check_guidance is not defined in scripts/lib-required-checks.sh"
else
  echo "(a) unit-test red, real log format"
  run_helper ok "$UNIT_CHECK_CONTEXT" push-docs yes
  show "$OUT"
  [[ "$RC" == "0" ]] && ok "returns 0" || bad "returns $RC"
  has "names printed from literal ^[ colour codes (the real gh format)" "src/tests/p1512-chat-ui.test.tsx › conversation › P1554: jump down" "$OUT"
  has "names printed from real ESC colour codes" "src/tests/p1631-other.test.tsx › edit" "$OUT"
  has "a test outside src/ is printed" "tools/kanban/board.test.ts › opens" "$OUT"
  has "a suite-level failure with no test name is printed" "src/tests/broken-import.test.ts" "$OUT"
  hasnt "a passing file is not listed" "fine.test.ts" "$OUT"
  hasnt "a FAIL line that is not a test file is not listed" "network down" "$OUT"
  hasnt "no redirect token in the output" ">" "$OUT"
  hasnt "no input-redirect token in the output" "<" "$OUT"
  hasnt "no pipe token in the output" "|" "$OUT"
  hasnt "no command separator in the output" ";" "$OUT"
  hasnt "no ampersand in the output" "&" "$OUT"
  hasnt "no dollar in the output" '$' "$OUT"
  hasnt "no backtick in the output" '`' "$OUT"
  hasnt "no carriage return from the CRLF log" $'\r' "$OUT"
  hasnt "no literal colour codes left" "^[" "$OUT"
  hasnt "no ESC bytes left" $'\033' "$OUT"
  hasnt "no job, step or timestamp prefix in a name" "Unit tests" "$OUT"
  n="$(printf '%s\n' "$OUT" | grep -c 'p1512-chat-ui.test.tsx')"
  [[ "$n" == "1" ]] && ok "duplicate FAIL line deduped" || bad "p1512 listed $n times"
  has "next step printed" "re-run ./scripts/git-ops.sh push-docs" "$OUT"
  has "delete command printed" "git push origin --delete ${BRANCH}" "$OUT"
  has "delete needs a push window" "push window" "$OUT"
  calls="$(cat "$GH_CALLS")"
  has "run lookup is scoped to this push's staging branch" "--branch ${BRANCH}" "$calls"
  has "run lookup is scoped to this commit" "--commit ${SHA}" "$calls"
  has "the log of the newest red run is read" "run view 424242" "$calls"

  echo "(b) non-unit check red"
  run_helper ok "audit-privacy" push-docs yes
  hasnt "no test list for a non-unit check" "Failing tests" "$OUT"
  has "next step printed" "re-run ./scripts/git-ops.sh push-docs" "$OUT"
  [[ -s "$GH_CALLS" ]] && bad "gh was called for a non-unit check" || ok "gh not called for a non-unit check"

  echo "(c) the lookup cannot finish"
  for mode in fail badid viewfail; do
    run_helper "$mode" "$UNIT_CHECK_CONTEXT" push-docs yes
    [[ "$RC" == "0" ]] && ok "$mode: returns 0" || bad "$mode: returns $RC"
    has "$mode: fallback list command printed" "gh run list --commit ${SHA} --branch ${BRANCH}" "$OUT"
    has "$mode: fallback log command printed" "--log-failed" "$OUT"
    hasnt "$mode: no partial test list" "Failing tests" "$OUT"
  done
  show "$OUT"
  run_helper hang "$UNIT_CHECK_CONTEXT" push-docs yes
  [[ "$RC" == "0" ]] && ok "hang: returns 0" || bad "hang: returns $RC"
  (( ELAPSED <= 10 )) && ok "bound holds against a gh that ignores SIGALRM (${ELAPSED}s, 2s bound per call)" \
    || bad "bound did not hold against a gh that ignores SIGALRM (${ELAPSED}s)"
  has "hang: fallback printed" "gh run list --commit ${SHA}" "$OUT"
  sleep 1
  if pgrep -f "sleep 61.814" >/dev/null 2>&1; then bad "a hung gh stub is still running"; pkill -f "sleep 61.814"; else ok "no hung gh left running"; fi

  echo "(d) which run is read"
  STUB_RUNS_OVERRIDE='[{"databaseId":999,"conclusion":""},{"databaseId":424242,"conclusion":"failure"}]'
  run_helper ok "$UNIT_CHECK_CONTEXT" push-docs yes
  hasnt "newest run still running: an older attempt is not reported" "Failing tests" "$OUT"
  hasnt "newest run still running: no log read" "run view" "$(cat "$GH_CALLS")"
  STUB_RUNS_OVERRIDE='[{"databaseId":998,"conclusion":"skipped"},{"databaseId":424242,"conclusion":"failure"}]'
  run_helper ok "$UNIT_CHECK_CONTEXT" push-docs yes
  hasnt "newest run skipped: no names" "Failing tests" "$OUT"
  STUB_RUNS_OVERRIDE='[{"databaseId":424242,"conclusion":"cancelled"}]'
  run_helper ok "$UNIT_CHECK_CONTEXT" push-docs yes
  has "newest run cancelled: its failures are read" "Failing tests" "$OUT"
  STUB_RUNS_OVERRIDE='[]'
  run_helper ok "$UNIT_CHECK_CONTEXT" push-docs yes
  has "no run found: fallback printed" "gh run list --commit ${SHA}" "$OUT"
  unset STUB_RUNS_OVERRIDE

  echo "(e) wording per command"
  run_helper ok "$UNIT_CHECK_CONTEXT" push-docs yes
  has "push-docs says without --resume" "without --resume" "$OUT"
  run_helper ok "$UNIT_CHECK_CONTEXT" "ship-to-prod p950" no
  show "$OUT"
  hasnt "ship-to-prod does not mention --resume" "--resume" "$OUT"
  has "ship-to-prod next step carries its P-number" "re-run ./scripts/git-ops.sh ship-to-prod p950" "$OUT"
  has "ship-to-prod says a re-run moves its branch" "deletes or moves the staging branch" "$OUT"
  has "ship-to-prod names the delete for when it is not re-run" "git push origin --delete ${BRANCH}" "$OUT"

  echo "(f) more than 10 failures, a log past the pipe buffer, under set -euo pipefail"
  OUT="$(STUB_MODE=many STUB_RUNS="$RUNS_RED" RED_CHECK_GH_BOUND=10 bash -c '
    set -euo pipefail
    source "$1/scripts/lib-datetime.sh"; source "$2"
    RC_FAILED_CONTEXT="$UNIT_CHECK_CONTEXT"; RC_FAILED_CONCLUSION=failure
    print_red_check_guidance push-docs "$3" "$4" yes
    echo "helper-returned=$?"' _ "$REPO_ROOT" "$LIB" "$SHA" "$BRANCH" 2>&1)"
  has "the caller continues after the helper under set -e" "helper-returned=0" "$OUT"
  n="$(printf '%s\n' "$OUT" | grep -c 'src/tests/t[0-9]*\.test\.ts')"
  [[ "$n" == "10" ]] && ok "capped at 10 names" || bad "printed $n names (want 10)"
fi

echo "(g) the two red-check blocks in git-ops.sh, executed"
blk_ship="$(awk '/echo "  ❌ ship-to-prod: .\$\{RC_FAILED_CONTEXT\}. concluded/{f=1} f{print} f&&/die "CI check failed/{exit}' "$G")"
blk_push="$(awk '/echo "  ❌ push-docs: .\$\{RC_FAILED_CONTEXT\}. concluded/{f=1} f{print} f&&/die "CI check failed/{exit}' "$G")"
[[ -n "$blk_ship" && -n "$blk_push" ]] && ok "both red-check blocks found" || bad "a red-check block was not found"
hasnt "ship-to-prod block no longer says left for inspection" "left for inspection" "$blk_ship"
hasnt "push-docs block no longer says left for inspection" "left for inspection" "$blk_push"
run_block() { # run_block BLOCK; sets BOUT, BRC. Runs the block as git-ops would, with stubs.
  : > "$GH_CALLS"; : > "$GIT_CALLS"
  BSTATE="$STUB_DIR/push-docs-resume"; echo "$SHA $BRANCH" > "$BSTATE"
  BOUT="$(STUB_MODE=ok STUB_RUNS="$RUNS_RED" RED_CHECK_GH_BOUND=2 bash -c '
    set -euo pipefail
    source "$1/scripts/lib-datetime.sh"; source "$2"
    die() { echo "DIE: $*" 1>&2; exit 1; }
    REPO_ROOT=/nonexistent; rc_status=2; local_sha="$3"; staging_branch="$4"; pn=p950
    resume_state="$5"; RC_FAILED_CONTEXT="$UNIT_CHECK_CONTEXT"; RC_FAILED_CONCLUSION=failure
    eval "if (( rc_status == 2 )); then
    $6
    fi"
    echo "fell through"' _ "$REPO_ROOT" "$LIB" "$SHA" "$BRANCH" "$BSTATE" "$1" 2>&1)"
  BRC=$?
}
run_block "$blk_push"
[[ "$BRC" == "1" ]] && ok "push-docs red block exits 1" || bad "push-docs red block exit $BRC (want 1)"
has "push-docs red block dies with the check" "DIE: CI check failed" "$BOUT"
hasnt "push-docs red block does not fall through" "fell through" "$BOUT"
[[ -e "$BSTATE" ]] && bad "push-docs red block left its run state" || ok "push-docs red block removed its run state"
has "push-docs red block printed the failing tests" "Failing tests" "$BOUT"
[[ -s "$GIT_CALLS" ]] && bad "push-docs red block ran git" || ok "push-docs red block ran no git command (no delete, no push)"
run_block "$blk_ship"
[[ "$BRC" == "1" ]] && ok "ship-to-prod red block exits 1" || bad "ship-to-prod red block exit $BRC (want 1)"
has "ship-to-prod red block dies with the check" "DIE: CI check failed" "$BOUT"
has "ship-to-prod red block names its P-number" "ship-to-prod p950" "$BOUT"
[[ -s "$GIT_CALLS" ]] && bad "ship-to-prod red block ran git" || ok "ship-to-prod red block ran no git command"
pos_rm="$(printf '%s\n' "$blk_push" | grep -n '^ *rm -f "\$resume_state"' | head -1 | cut -d: -f1)"
pos_help="$(printf '%s\n' "$blk_push" | grep -n '^ *print_red_check_guidance' | head -1 | cut -d: -f1)"
[[ -n "$pos_rm" && -n "$pos_help" && "$pos_rm" -lt "$pos_help" ]] && ok "run state cleared before the helper's network calls" \
  || bad "the run state is not cleared before the helper (a Ctrl-C during the lookup would leave it)"
n_timeout="$(grep -c 'timed out after ${MAX_WAIT}s waiting for' "$G")"
[[ "$n_timeout" == "2" ]] && ok "timeout branch text present in both commands" || bad "timeout text count is $n_timeout (want 2)"

echo
echo "-----------------------------"
echo "  passed: $PASS   failed: $FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1
