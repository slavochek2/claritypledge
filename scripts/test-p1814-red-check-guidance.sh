#!/usr/bin/env bash
# Canary for P1814: a RED required check during push-docs / ship-to-prod must say what to do next.
#
#   (a) unit-test red, gh returns a failed log with two FAIL lines: both names, next step, delete command.
#   (b) a non-unit check red (audit-privacy): no log lookup at all (gh stub never asked for logs).
#   (c) unit-test red, gh fails or hangs: fallback command printed, helper returns 0, the bound holds.
#   (d) wording: push-docs says "without --resume", ship-to-prod does not.
#   (e) structure: both red-check blocks call the helper; push-docs still clears its run state
#       before die; the timeout branch text is unchanged in both commands.
#
# P1814_ROOT (optional) points at another tree holding scripts/ (used to prove this canary fails
# against the code as it was before the helper existed).

. "$(dirname "${BASH_SOURCE[0]}")/lib/scrub-git-env.sh" || exit 1
set -uo pipefail

REPO_ROOT="${P1814_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
source "$REPO_ROOT/scripts/lib-datetime.sh"
source "$REPO_ROOT/scripts/lib-required-checks.sh"

PASS=0
FAIL=0
STUB_DIR="$(mktemp -d)"
trap 'rm -rf "$STUB_DIR"' EXIT
export PATH="$STUB_DIR:$PATH"
export GH_CALLS="$STUB_DIR/gh-calls.log"

ok()  { PASS=$((PASS+1)); echo "  ok: $1"; }
bad() { FAIL=$((FAIL+1)); echo "  FAIL: $1"; }
has() { # has <label> <needle> <haystack>
  case "$3" in *"$2"*) ok "$1" ;; *) bad "$1 (missing: $2)" ;; esac
}
hasnt() {
  case "$3" in *"$2"*) bad "$1 (unexpected: $2)" ;; *) ok "$1" ;; esac
}

# gh stub. STUB_MODE: ok | fail | hang. Every call is logged.
cat > "$STUB_DIR/gh" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$GH_CALLS"
case "${STUB_MODE:-ok}" in
  fail) exit 1 ;;
  hang) exec sleep 60 ;;
esac
case "$*" in
  "run list"*) echo 424242 ;;
  "run view"*)
    printf 'noise line\n'
    printf ' \033[31mFAIL\033[39m  src/tests/p1512-chat-ui.test.tsx > jump down\n'
    printf ' FAIL  src/tests/p1512-chat-ui.test.tsx > jump down\n'
    printf ' FAIL  src/tests/p1631-other.test.tsx > edit\n'
    ;;
esac
exit 0
STUB
chmod +x "$STUB_DIR/gh"

SHA=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
BRANCH="staging/doc-bbbbbbbbb"

run_helper() { # run_helper <mode> <ctx> <cmd> <resume yes|no>  -> sets OUT, RC, ELAPSED
  : > "$GH_CALLS"
  export STUB_MODE="$1" RED_CHECK_GH_BOUND=2
  RC_FAILED_CONTEXT="$2"; RC_FAILED_CONCLUSION="failure"
  local t0=$SECONDS
  OUT="$(print_red_check_guidance "$3" "$SHA" "$BRANCH" "$4" 2>&1)"
  RC=$?
  ELAPSED=$((SECONDS - t0))
}

if ! declare -F print_red_check_guidance >/dev/null; then
  bad "print_red_check_guidance is not defined in scripts/lib-required-checks.sh"
else
  echo "(a) unit-test red, log readable"
  run_helper ok "$UNIT_CHECK_CONTEXT" push-docs yes
  echo "$OUT" | sed 's/^/      | /'
  check_rc="$RC"
  [[ "$check_rc" == "0" ]] && ok "returns 0" || bad "returns $check_rc"
  has "names the failed check" "$UNIT_CHECK_CONTEXT" "$OUT"
  has "first failing test printed" "src/tests/p1512-chat-ui.test.tsx" "$OUT"
  has "second failing test printed" "src/tests/p1631-other.test.tsx" "$OUT"
  has "test name printed, not only the file" "p1512-chat-ui.test.tsx › jump down" "$OUT"
  hasnt "no redirect token in the output (shell-safety.md)" ">" "$OUT"
  hasnt "no pipe token in the output (shell-safety.md)" "|" "$OUT"
  n="$(printf '%s\n' "$OUT" | grep -c 'p1512-chat-ui.test.tsx')"
  [[ "$n" == "1" ]] && ok "duplicate FAIL line deduped" || bad "p1512 listed $n times"
  hasnt "ANSI escapes stripped" $'\033' "$OUT"
  has "next step printed" "re-run ./scripts/git-ops.sh push-docs" "$OUT"
  has "delete command printed" "git push origin --delete ${BRANCH}" "$OUT"
  has "delete needs a push window" "push window" "$OUT"

  echo "(b) non-unit check red"
  run_helper ok "audit-privacy" push-docs yes
  echo "$OUT" | sed 's/^/      | /'
  has "names the failed check" "audit-privacy" "$OUT"
  has "next step printed" "re-run ./scripts/git-ops.sh push-docs" "$OUT"
  if grep -q "run view\|run list" "$GH_CALLS" 2>/dev/null; then bad "gh was asked for logs for a non-unit check"; else ok "gh not called for a non-unit check"; fi

  echo "(c) unit-test red, gh unavailable"
  run_helper fail "$UNIT_CHECK_CONTEXT" push-docs yes
  echo "$OUT" | sed 's/^/      | /'
  [[ "$RC" == "0" ]] && ok "gh failing: returns 0" || bad "gh failing: returns $RC"
  has "fallback command printed" "gh run list --commit ${SHA}" "$OUT"
  has "fallback log command printed" "--log-failed" "$OUT"
  run_helper hang "$UNIT_CHECK_CONTEXT" push-docs yes
  echo "$OUT" | sed 's/^/      | /'
  [[ "$RC" == "0" ]] && ok "gh hanging: returns 0" || bad "gh hanging: returns $RC"
  (( ELAPSED <= 8 )) && ok "bound holds (${ELAPSED}s with a 2s bound, gh sleeps 60s)" || bad "bound did not hold (${ELAPSED}s)"
  has "fallback printed after a hang" "gh run list --commit ${SHA}" "$OUT"

  echo "(d) wording per command"
  run_helper ok "$UNIT_CHECK_CONTEXT" push-docs yes
  has "push-docs says without --resume" "without --resume" "$OUT"
  run_helper ok "$UNIT_CHECK_CONTEXT" ship-to-prod no
  echo "$OUT" | sed 's/^/      | /'
  hasnt "ship-to-prod does not mention --resume" "--resume" "$OUT"
  has "ship-to-prod next step names its own command" "re-run ./scripts/git-ops.sh ship-to-prod" "$OUT"
  hasnt "ship-to-prod does not ask for a hand delete (its branch is moved by the re-run)" "git push origin --delete" "$OUT"
fi

echo "(e) structure of the two red-check blocks in git-ops.sh"
G="$REPO_ROOT/scripts/git-ops.sh"
blk_ship="$(awk '/echo "  ❌ ship-to-prod: .\$\{RC_FAILED_CONTEXT\}. concluded/{f=1} f{print} f&&/die "CI check failed/{exit}' "$G")"
blk_push="$(awk '/echo "  ❌ push-docs: .\$\{RC_FAILED_CONTEXT\}. concluded/{f=1} f{print} f&&/die "CI check failed/{exit}' "$G")"
has "ship-to-prod block calls the helper" 'print_red_check_guidance "ship-to-prod"' "$blk_ship"
has "push-docs block calls the helper" 'print_red_check_guidance "push-docs"' "$blk_push"
hasnt "ship-to-prod block lost the old inspection text" "left for inspection" "$blk_ship"
hasnt "push-docs block lost the old inspection text" "left for inspection" "$blk_push"
has "push-docs block still clears the run state" 'rm -f "$resume_state"' "$blk_push"
pos_rm="$(printf '%s\n' "$blk_push" | grep -n 'rm -f "\$resume_state"' | head -1 | cut -d: -f1)"
pos_die="$(printf '%s\n' "$blk_push" | grep -n 'die "CI check failed' | head -1 | cut -d: -f1)"
pos_help="$(printf '%s\n' "$blk_push" | grep -n 'print_red_check_guidance' | head -1 | cut -d: -f1)"
[[ -n "$pos_rm" && -n "$pos_die" && "$pos_rm" -lt "$pos_die" ]] && ok "rm -f resume_state comes before die" || bad "rm -f resume_state is not before die"
[[ -n "$pos_help" && -n "$pos_rm" && "$pos_help" -lt "$pos_rm" ]] && ok "helper runs before the state is cleared" || bad "helper is not before rm -f"
n_timeout="$(grep -c 'timed out after ${MAX_WAIT}s waiting for' "$G")"
[[ "$n_timeout" == "2" ]] && ok "timeout branch text present in both commands" || bad "timeout text count is $n_timeout (want 2)"
grep -q 'ship-to-prod: timed out after' "$G" && grep -q 'push-docs: timed out after' "$G" \
  && ok "timeout wording intact for both commands" || bad "timeout wording changed"

echo
echo "-----------------------------"
echo "  passed: $PASS   failed: $FAIL"
[[ "$FAIL" -eq 0 ]] || exit 1
