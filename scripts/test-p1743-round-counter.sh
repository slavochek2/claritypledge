#!/usr/bin/env bash
# test-p1743-round-counter.sh — canary for P1743.
#
# review_receipt.py snapshot counts the review rounds taken on the same files in the last 7 days
# and prints the count to STDERR; from round 10 on it also prints a STOP line. stdout stays the
# snapshot path alone and the exit code never changes. A test-only clock (REVIEW_RECEIPT_NOW)
# makes the 7-day window deterministic.
#
# RECEIPT_UNDER_TEST names another copy of the script, to prove this canary fails on pre-fix code.
# Output contract: no redirect tokens in status lines.
set -eu
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE
unset CLAUDE_CODE_SESSION_ID
unset REVIEW_RECEIPT_NOW

SRC="$(cd "$(dirname "$0")/.." && pwd)"
PY="${RECEIPT_UNDER_TEST:-$SRC/scripts/review_receipt.py}"

work="$(mktemp -d)"
trap 'chmod -R u+rwx "$work" 2>/dev/null; rm -rf "$work"' EXIT
OUT="$work/stdout.txt"
ERR="$work/stderr.txt"
RC=0

passed=0
failed=0
check() {  # check NAME CMD... — passes when the command succeeds
  local name="$1"
  shift
  if "$@"; then
    echo "ok   ${name}"
    passed=$((passed + 1))
  else
    echo "FAIL ${name}"
    sed 's/^/     stderr: /' "$ERR" 2>/dev/null || true
    failed=$((failed + 1))
  fi
}

snap() {  # run snapshot with the given args; stdout to $OUT, stderr to $ERR, exit code in $RC
  RC=0
  python3 "$PY" snapshot "$@" > "$OUT" 2> "$ERR" || RC=$?
}

err_has() { grep -qxF -- "$1" "$ERR"; }
err_lacks() { ! grep -qF -- "$1" "$ERR"; }
stdout_is_path() {
  [[ "$(wc -l < "$OUT" | tr -d ' ')" -eq 1 ]] \
    && [[ "$(cat "$OUT")" =~ /\.review-snapshots/[0-9a-f]{16}\.json$ ]] \
    && [[ -f "$(cat "$OUT")" ]]
}
rc_is() { [[ "$RC" -eq "$1" ]]; }
round_line() { echo "review round $1 on these files (7 days)"; }
stop_line() { echo "STOP: review round $1 on these files — ask the founder before running reviewers"; }

newrepo() {  # newrepo NAME — a repo with src/a.ts and src/b.ts committed
  local d="$work/$1"
  git init -q "$d"
  git -C "$d" config user.email canary@example.com
  git -C "$d" config user.name canary
  mkdir -p "$d/src"
  echo "export const a = 1;" > "$d/src/a.ts"
  echo "export const b = 1;" > "$d/src/b.ts"
  git -C "$d" add -A
  git -C "$d" commit -q -m seed
}

# 1. Rounds count up; stdout is the path alone.
newrepo r1; cd "$work/r1"
snap -- src/a.ts
check "round 1: line printed" err_has "$(round_line 1)"
check "round 1: stdout is the path alone" stdout_is_path
check "round 1: exit 0" rc_is 0
snap -- src/a.ts
check "round 2: line printed" err_has "$(round_line 2)"
check "round 2: stdout is the path alone" stdout_is_path
snap src/a.ts
check "bare args still work and count (round 3)" err_has "$(round_line 3)"
snap
check "no files: usage, exit 2" rc_is 2
check "no files: usage message kept" grep -q "usage: review_receipt.py snapshot" "$ERR"

# 2. The 7-day window follows the recorded ts, read through the test clock.
newrepo r2; cd "$work/r2"
REVIEW_RECEIPT_NOW=2026-11-01T00:00:00Z snap -- src/a.ts
check "window: first round" err_has "$(round_line 1)"
REVIEW_RECEIPT_NOW=2026-11-07T23:00:00Z snap -- src/a.ts
check "window: 6 days later still counts together" err_has "$(round_line 2)"
REVIEW_RECEIPT_NOW=2026-11-20T00:00:00Z snap -- src/a.ts
check "window: older than 7 days by ts is not counted" err_has "$(round_line 1)"

# 3. No shared file, no shared count; a later snapshot of both joins them.
newrepo r3; cd "$work/r3"
snap -- src/a.ts
snap -- src/b.ts
check "no shared file: a different file is round 1" err_has "$(round_line 1)"
snap -- src/a.ts src/b.ts
check "overlap with both earlier rounds counts all three" err_has "$(round_line 3)"

# 4. Another worktree's path is a different place.
newrepo r4; cd "$work/r4"
snap -- src/a.ts
git worktree add -q "$work/r4wt" -b wt-branch
cd "$work/r4wt"
snap -- src/a.ts
check "worktree: the same file in another worktree is round 1" err_has "$(round_line 1)"
check "worktree: stdout is the path alone" stdout_is_path

# 5. A symlinked root counts together with the real path.
newrepo r5; cd "$work/r5"
snap -- src/a.ts
ln -s "$work/r5" "$work/r5link"
cd "$work"
snap -- r5link/src/a.ts
check "symlinked root: counted with the real path" err_has "$(round_line 2)"

# 6. Two repos, passed in reverse order, count together.
newrepo ra; newrepo rb; cd "$work"
snap -- ra/src/a.ts rb/src/b.ts
check "two repos: first order is round 1" err_has "$(round_line 1)"
snap -- rb/src/b.ts ra/src/a.ts
check "two repos: reverse order is round 2" err_has "$(round_line 2)"
check "two repos: stdout is the path alone" stdout_is_path

# 7. STOP: silent at 9, printed at 10 and 11.
newrepo r7; cd "$work/r7"
for i in 1 2 3 4 5 6 7 8 9 10 11; do
  snap -- src/a.ts
  case "$i" in
    9) check "stop: none at round 9" err_lacks "STOP:"
       check "stop: round 9 counted" err_has "$(round_line 9)" ;;
    10) check "stop: printed at round 10" err_has "$(stop_line 10)"
        check "stop: exit 0 at round 10" rc_is 0
        check "stop: stdout still the path alone" stdout_is_path ;;
    11) check "stop: printed again at round 11" err_has "$(stop_line 11)" ;;
  esac
done

# 8. A count that jumps from 9 to 11 still prints the stop.
newrepo r8; cd "$work/r8"
for i in 1 2 3 4 5 6 7 8; do snap -- src/a.ts; done
snap -- src/b.ts
snap -- src/b.ts
check "jump: no stop yet on the b rounds" err_lacks "STOP:"
snap -- src/a.ts src/b.ts
check "jump: the joining round is 11 and prints STOP" err_has "$(stop_line 11)"

# 9. --continued-to M silences the stop below M and prints it from M.
newrepo r9; cd "$work/r9"
for i in 1 2 3 4 5 6 7 8 9; do snap -- src/a.ts; done
silent=1
for i in 10 11 12 13 14 15 16 17 18 19; do
  snap --continued-to 20 -- src/a.ts
  grep -qF "STOP:" "$ERR" && silent=0
  err_has "$(round_line "$i")" || silent=0
done
check "continued-to 20: silent at rounds 10 to 19" [ "$silent" -eq 1 ]
snap --continued-to 20 -- src/a.ts
check "continued-to 20: stop prints at round 20" err_has "$(stop_line 20)"
check "continued-to 20: stdout is the path alone" stdout_is_path

# 10. Malformed snapshots are skipped; the command result does not change.
newrepo r10; cd "$work/r10"
snap -- src/a.ts
store="$work/r10/.git/.review-snapshots"
printf '{"ts": "2026-11-28T00:00:00Z", "gro' > "$store/torn.json"
printf '{"ts":"2026-11-28T00:00:00Z","groups":[]}' > "$store/wrongtype.json"
printf '{"ts":"2026-11-28T00:00:00Z","groups":{"x":"str"}}' > "$store/wrongtype2.json"
printf '{"ts":"2026-11-28T00:00:00Z","groups":{"x":{"y":"str"}}}' > "$store/wrongtype3.json"
mkdir "$store/dir.json"
snap -- src/a.ts
check "malformed: valid rounds still counted" err_has "$(round_line 2)"
check "malformed: stdout is the path alone" stdout_is_path
check "malformed: exit 0" rc_is 0

# 11. A scan failure is reported, and the result is unchanged.
newrepo r11; cd "$work/r11"
snap -- src/a.ts
store="$work/r11/.git/.review-snapshots"
chmod 300 "$store"
if [[ -r "$store" ]]; then
  echo "skip scan failure: permissions are not enforced for this user (root?)"
else
  snap -- src/a.ts
  check "scan failure: unavailable line printed" grep -q "^review round count unavailable (" "$ERR"
  check "scan failure: no round line" err_lacks "on these files"
  check "scan failure: stdout is the path alone" stdout_is_path
  check "scan failure: exit 0" rc_is 0
fi
chmod 700 "$store"

echo "=== Results: ${passed} passed, ${failed} failed ==="
exit "$failed"
