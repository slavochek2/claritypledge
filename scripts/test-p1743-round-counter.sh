#!/usr/bin/env bash
# test-p1743-round-counter.sh — canary for P1743 + P1753.
#
# review_receipt.py snapshot counts the review rounds taken on the same files in the last 7 days
# and prints the count to STDERR. P1766: the count is information only and stops nothing. A test-only clock (REVIEW_RECEIPT_NOW) makes the 7-day window deterministic.
#
# RECEIPT_UNDER_TEST names another copy of the script, to prove this canary fails on pre-fix code.
# Output contract: no redirect tokens in status lines.
set -eu
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE
unset CLAUDE_CODE_SESSION_ID DSH_SESSION_ID DSH_PROFILE CODEX_THREAD_ID CODEX_SANDBOX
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
stdout_is_empty() { [[ ! -s "$OUT" ]]; }
rc_is() { [[ "$RC" -eq "$1" ]]; }
round_line() { echo "review round $1 on these files (7 days)"; }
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

# 2. The 7-day window follows the recorded ts. The test clock moves only the window's "now";
# older rounds are seeded by rewriting the stored ts of a snapshot.
age_ts() {  # age_ts SNAPSHOT TS — rewrite the ts field of a stored snapshot
  python3 -I -c 'import json,sys; p=sys.argv[1]; b=json.load(open(p)); b["ts"]=sys.argv[2]; open(p,"w").write(json.dumps(b, sort_keys=True))' "$1" "$2"
}
newrepo r2; cd "$work/r2"
snap -- src/a.ts
check "window: first round" err_has "$(round_line 1)"
age_ts "$(cat "$OUT")" 2026-11-01T00:00:00Z
REVIEW_RECEIPT_NOW=2026-11-07T23:00:00Z snap -- src/a.ts
check "window: 6 days later still counts together" err_has "$(round_line 2)"
age_ts "$(cat "$OUT")" 2026-11-07T23:00:00Z
REVIEW_RECEIPT_NOW=2026-11-20T00:00:00Z snap -- src/a.ts
check "window: older than 7 days by ts is not counted" err_has "$(round_line 1)"

# 2b. A ts exactly 7 days before the clock still counts; one second older does not.
newrepo r2b; cd "$work/r2b"
snap -- src/a.ts
age_ts "$(cat "$OUT")" 2026-11-01T00:00:00Z
REVIEW_RECEIPT_NOW=2026-11-08T00:00:00Z snap -- src/a.ts
check "window: exactly 7 days old still counts" err_has "$(round_line 2)"
newrepo r2c; cd "$work/r2c"
snap -- src/a.ts
age_ts "$(cat "$OUT")" 2026-10-31T23:59:59Z
REVIEW_RECEIPT_NOW=2026-11-08T00:00:00Z snap -- src/a.ts
check "window: 7 days and one second old does not count" err_has "$(round_line 1)"

# 2d. The test clock never reaches stored data: the stored ts is real time.
newrepo r2d; cd "$work/r2d"
REVIEW_RECEIPT_NOW=2099-01-01T00:00:00Z snap -- src/a.ts
stored_ts_is_real() {
  python3 -I -c 'import json,sys,time,calendar; b=json.load(open(sys.argv[1])); t=calendar.timegm(time.strptime(b["ts"],"%Y-%m-%dT%H:%M:%SZ")); sys.exit(0 if abs(time.time()-t)<300 else 1)' "$(cat "$OUT")"
}
check "clock: stored ts is real time, not the test clock" stored_ts_is_real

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

# 7. P1766: the count stops nothing, at any round.
newrepo r7; cd "$work/r7"
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do snap -- src/a.ts; done
check "count: round 12 is still printed" err_has "$(round_line 12)"
check "count: no STOP line" err_lacks "STOP:"
check "count: exit 0" rc_is 0
check "count: stdout is the path alone" stdout_is_path

# 10. Malformed snapshots are skipped; the command result does not change.
newrepo r10; cd "$work/r10"
snap -- src/a.ts
age_ts "$(cat "$OUT")" 2026-11-27T00:00:00Z  # the clock below is 2026-11-28; no snapshot may be in its future
store="$work/r10/.git/.review-snapshots"
printf '{"ts": "2026-11-28T00:00:00Z", "gro' > "$store/torn.json"
printf '{"ts":"2026-11-28T00:00:00Z","groups":[]}' > "$store/wrongtype.json"
printf '{"ts":"2026-11-28T00:00:00Z","groups":{"x":"str"}}' > "$store/wrongtype2.json"
printf '{"ts":"2026-11-28T00:00:00Z","groups":{"x":{"y":"str"}}}' > "$store/wrongtype3.json"
mkdir "$store/dir.json"
REVIEW_RECEIPT_NOW=2026-11-28T00:00:00Z snap -- src/a.ts
check "malformed: valid rounds still counted" err_has "$(round_line 2)"
check "malformed: stdout is the path alone" stdout_is_path
check "malformed: exit 0" rc_is 0

# 10b. An in-window snapshot whose matching entry has no fingerprint is not counted; a
# well-formed entry beside a malformed one still matches.
newrepo r10b; cd "$work/r10b"
store="$work/r10b/.git/.review-snapshots"
mkdir -p "$store"
aabs="$work/r10b/src/a.ts"
printf '{"ts":"2026-11-28T00:00:00Z","groups":{"x":{"k":["%s"]}}}' "$aabs" > "$store/nofp.json"
REVIEW_RECEIPT_NOW=2026-11-28T00:00:00Z snap -- src/a.ts
check "no fingerprint: the entry is not counted" err_has "$(round_line 1)"
age_ts "$(cat "$OUT")" 2026-11-27T00:00:00Z
printf '{"ts":"2026-11-28T00:00:00Z","groups":{"x":{"k":["%s"],"j":["%s","h"]}}}' "$aabs" "$aabs" > "$store/mixed.json"
REVIEW_RECEIPT_NOW=2026-11-28T00:00:00Z snap -- src/a.ts
check "no fingerprint: a valid entry beside a bad one still counts" err_has "$(round_line 3)"

# 10c. A symlink FILE counts apart from its target.
newrepo r10c; cd "$work/r10c"
ln -s a.ts src/link.ts
snap -- src/a.ts
snap -- src/link.ts
check "symlink file: counted apart from its target" err_has "$(round_line 1)"
snap -- src/link.ts
check "symlink file: counts with itself" err_has "$(round_line 2)"

# 10d. --continued-to is gone and names its replacement (P1766).
newrepo r10d; cd "$work/r10d"
for a in "--continued-to 10 -- src/a.ts" "--continued-to 10 src/a.ts" "--continued-to -- src/a.ts"; do
  # shellcheck disable=SC2086
  snap $a
  check "continued-to ($a): exit 2" rc_is 2
  check "continued-to ($a): names --after-hold" grep -qF -- "--after-hold" "$ERR"
done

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

# 12. Same session: rounds that snapshot only the changed files still reach STOP.
many_files() {  # many_files REPO — commits f1.ts..f12.ts
  local i
  for i in 1 2 3 4 5 6 7 8 9 10 11 12; do echo "export const f$i = 1;" > "$1/src/f$i.ts"; done
  git -C "$1" add -A
  git -C "$1" commit -q -m files
}
newrepo r12; many_files "$work/r12"; cd "$work/r12"
all12="src/f1.ts src/f2.ts src/f3.ts src/f4.ts src/f5.ts src/f6.ts src/f7.ts src/f8.ts src/f9.ts src/f10.ts src/f11.ts src/f12.ts"
CLAUDE_CODE_SESSION_ID=sess-wide snap -- $all12
for i in 1 2 3 4; do
  CLAUDE_CODE_SESSION_ID=sess-wide snap -- "src/f$i.ts"
  case "$i" in
    3) check "wide round then single files: no stop at round 4" err_lacks "STOP:"
       check "wide round then single files: round 4 counted" err_has "$(round_line 4)" ;;
    4) check "wide round then single files: STOP at round 5 (P1766: no stop)" err_lacks "STOP:"
       check "wide round then single files: exit 3 at round 5 (P1766: 0)" rc_is 0
       check "wide round then single files: 5th index line written" [ "$(wc -l < "$work/r12/.git/.review-snapshots/sessions/sess-wide.txt" | tr -d ' ')" -eq 5 ] ;;
  esac
done

# 12b. Same session chain {f1,f2},{f2,f3},...: STOP at the 5th with exit 3.
newrepo r12b; many_files "$work/r12b"; cd "$work/r12b"
for i in 1 2 3 4 5; do
  CLAUDE_CODE_SESSION_ID=sess-chain snap -- "src/f$i.ts" "src/f$((i + 1)).ts"
  case "$i" in
    4) check "chain: no stop at round 4" err_lacks "STOP:"
       check "chain: round 4 counted" err_has "$(round_line 4)" ;;
    5) check "chain: STOP at round 5 (P1766: no stop)" err_lacks "STOP:"
       check "chain: exit 3 at round 5 (P1766: 0)" rc_is 0 ;;
  esac
done

# 12c. Two sessions on overlapping files do not merge into one chain.
newrepo r12c; many_files "$work/r12c"; cd "$work/r12c"
CLAUDE_CODE_SESSION_ID=sess-a snap -- src/f1.ts src/f2.ts
CLAUDE_CODE_SESSION_ID=sess-b snap -- src/f2.ts src/f3.ts
CLAUDE_CODE_SESSION_ID=sess-a snap -- src/f3.ts src/f4.ts
check "two sessions: the bridge through another session is not followed" err_has "$(round_line 2)"

# 12d. Cross-repo, same session: the earlier round is stored in X's store, later rounds in Y's.
newrepo rx; newrepo ry; cd "$work"
CLAUDE_CODE_SESSION_ID=sess-x snap -- rx/src/a.ts ry/src/a.ts
CLAUDE_CODE_SESSION_ID=sess-x snap -- ry/src/a.ts
check "cross-repo: the round stored in the other repo counts" err_has "$(round_line 2)"
CLAUDE_CODE_SESSION_ID=sess-x snap -- ry/src/a.ts
check "cross-repo: and again" err_has "$(round_line 3)"

# 12e. Transitive cross-repo chain: 3 rounds on A/x, one on {A/x,B/x}, then {B/x} alone is round 5 (exit 3, no snap_dir created in B).
newrepo rta; newrepo rtb; cd "$work"
for i in 1 2 3; do CLAUDE_CODE_SESSION_ID=sess-t snap -- rta/src/a.ts; done
CLAUDE_CODE_SESSION_ID=sess-t snap -- rta/src/a.ts rtb/src/a.ts
CLAUDE_CODE_SESSION_ID=sess-t snap -- rtb/src/a.ts
check "transitive: the chain through the other repo's index counts (round 5)" err_has "$(round_line 5)"
check "transitive: STOP at round 5 (P1766: no stop)" err_lacks "STOP:"
check "transitive: exit 3 at round 5 (P1766: 0)" rc_is 0

# 12f. A corrupt session index loses nothing the local store establishes.
newrepo rci; cd "$work/rci"
for i in 1 2 3 4; do CLAUDE_CODE_SESSION_ID=sess-c snap -- src/a.ts; done
printf '\377\n' >> "$work/rci/.git/.review-snapshots/sessions/sess-c.txt"
CLAUDE_CODE_SESSION_ID=sess-c snap -- src/a.ts
check "corrupt index: round 5 still counted" err_has "$(round_line 5)"
check "corrupt index: STOP still printed (P1766: no stop)" err_lacks "STOP:"
check "corrupt index: no unavailable line" err_lacks "unavailable"
check "corrupt index: exit 3 (P1766: 0)" rc_is 0

# 12f2. One bad byte in the OTHER repo's index keeps that index's valid lines (cross-repo chain).
newrepo rcxa; newrepo rcxb; cd "$work"
for i in 1 2 3 4; do CLAUDE_CODE_SESSION_ID=sess-cx snap -- rcxa/src/a.ts rcxb/src/a.ts; done
printf '\377\n' >> "$work/rcxb/.git/.review-snapshots/sessions/sess-cx.txt"
CLAUDE_CODE_SESSION_ID=sess-cx snap -- rcxb/src/a.ts
check "corrupt other-repo index: round 5 still counted" err_has "$(round_line 5)"
check "corrupt other-repo index: STOP still printed (P1766: no stop)" err_lacks "STOP:"
check "corrupt other-repo index: exit 3 (P1766: 0)" rc_is 0

# 12f4. A line whose directory is corrupt does not hide the same snapshot's valid line in another index.
newrepo rpa; newrepo rpb; cd "$work"
for i in 1 2 3 4; do CLAUDE_CODE_SESSION_ID=sess-p snap -- rpa/src/a.ts rpb/src/a.ts; done
python3 -I -c 'import sys
p = sys.argv[1]; lines = open(p, "rb").read().splitlines()
first = lines[0]; cut = first.rindex(b"/")
open(p, "wb").write(b"\n".join([b"/no\xffsuch" + first[cut:]] + lines[1:]) + b"\n")' "$work/rpb/.git/.review-snapshots/sessions/sess-p.txt"
CLAUDE_CODE_SESSION_ID=sess-p snap -- rpb/src/a.ts
check "corrupt directory in one index: round 5 still counted" err_has "$(round_line 5)"
check "corrupt directory in one index: exit 3 (P1766: 0)" rc_is 0

# 12f3. No-session rounds in this repo and same-session rounds stored in another repo add up.
newrepo rua; newrepo rub; cd "$work"
for i in 1 2; do CLAUDE_CODE_SESSION_ID=sess-u snap -- rua/src/a.ts rub/src/a.ts; done
for i in 1 2; do snap -- rub/src/a.ts; done
CLAUDE_CODE_SESSION_ID=sess-u snap -- rub/src/a.ts
check "union: 2 indexed + 2 local + this one is round 5" err_has "$(round_line 5)"
check "union: exits 3 at round 5 (P1766: 0)" rc_is 0
# 12g. An entry counts only when both its path and its fingerprint are strings.
newrepo rnull; cd "$work/rnull"
store="$work/rnull/.git/.review-snapshots"
mkdir -p "$store"
printf '{"ts":"2026-11-28T00:00:00Z","groups":{"x":{"k":["%s",null]}}}' "$work/rnull/src/a.ts" > "$store/nullfp.json"
REVIEW_RECEIPT_NOW=2026-11-28T00:00:00Z snap -- src/a.ts
check "null fingerprint: not counted" err_has "$(round_line 1)"

# 12h. A snapshot more than an hour in the clock's future is skipped; half an hour still counts.
newrepo rfut; cd "$work/rfut"
store="$work/rfut/.git/.review-snapshots"
mkdir -p "$store"
printf '{"ts":"2026-11-28T02:00:00Z","groups":{"x":{"k":["%s","h"]}}}' "$work/rfut/src/a.ts" > "$store/future.json"
REVIEW_RECEIPT_NOW=2026-11-28T00:00:00Z snap -- src/a.ts
check "future-dated: 2 hours ahead is skipped" err_has "$(round_line 1)"
age_ts "$(cat "$OUT")" 2026-11-27T00:00:00Z
printf '{"ts":"2026-11-28T00:30:00Z","groups":{"x":{"k":["%s","h"]}}}' "$work/rfut/src/a.ts" > "$store/skew.json"
REVIEW_RECEIPT_NOW=2026-11-28T00:00:00Z snap -- src/a.ts
check "future-dated: 30 minutes ahead (skew) counts" err_has "$(round_line 3)"

# 12i. Usage errors write no snapshot.
newrepo ru; cd "$work/ru"
nsnaps() { find "$work/ru/.git/.review-snapshots" -maxdepth 1 -name '*.json' 2>/dev/null | wc -l | tr -d ' '; }
err_contains() { grep -qF -- "$1" "$ERR"; }
for bad in "--after-holdd x -- src/a.ts" "--after-hold=x -- src/a.ts" "src/b.ts -- src/a.ts" "--after-hold short -- src/a.ts" "--after-holdd x src/a.ts" "--after-hold -- src/a.ts"; do
  # shellcheck disable=SC2086
  snap $bad
  check "usage error ($bad): exit 2" rc_is 2
  check "usage error ($bad): usage line" err_contains "usage: review_receipt.py snapshot [--after-hold TEXT] -- FILE..."
done
check "usage errors: no snapshot written" [ "$(nsnaps)" = "0" ]
# 13. A closed or broken stderr leaves the path on stdout and exit 0 (below STOP_ROUND),
# and leaves empty stdout + exit 3 at round 5.
newrepo r13; cd "$work/r13"
RC=0
python3 "$PY" snapshot -- src/a.ts > "$OUT" 2>&- || RC=$?
check "closed stderr (round 1): stdout is the path alone" stdout_is_path
check "closed stderr (round 1): exit 0" rc_is 0
RC=0
python3 -I -c 'import os,subprocess,sys
r, w = os.pipe()
os.close(r)
out = open(sys.argv[1], "w")
p = subprocess.run([sys.executable, sys.argv[2], "snapshot", "--", "src/a.ts"], stdout=out, stderr=w)
os.close(w)
sys.exit(p.returncode)' "$OUT" "$PY" || RC=$?
check "broken stderr pipe (round 2): stdout is the path alone" stdout_is_path
check "broken stderr pipe (round 2): exit 0" rc_is 0
# 16. waive succeeds on clean history, refuses when an earlier untallied snapshot exists.
newrepo r16; cd "$work/r16"
for i in 1 2 3 4; do
  CLAUDE_CODE_SESSION_ID=sess-16 snap -- src/a.ts
  s="$(cat "$OUT")"
  CLAUDE_CODE_SESSION_ID=sess-16 python3 "$PY" tally --abandoned "$s" --reason "r$i" >/dev/null
done
RC=0
CLAUDE_CODE_SESSION_ID=sess-16 python3 "$PY" waive --reason "founder: ship as is" -- src/a.ts > "$OUT" 2> "$ERR" || RC=$?
check "waive (clean): waive exits 0" rc_is 0

newrepo r16b; cd "$work/r16b"
for i in 1 2 3; do
  CLAUDE_CODE_SESSION_ID=sess-16b snap -- src/a.ts
  s="$(cat "$OUT")"
  CLAUDE_CODE_SESSION_ID=sess-16b python3 "$PY" tally --abandoned "$s" --reason "r$i" >/dev/null
done
CLAUDE_CODE_SESSION_ID=sess-16b snap -- src/a.ts  # round 4 left untallied!
RC=0
CLAUDE_CODE_SESSION_ID=sess-16b python3 "$PY" waive --reason "founder: ship as is" -- src/a.ts > "$OUT" 2> "$ERR" || RC=$?
check "waive (earlier untallied): waive refuses exit 1" rc_is 1
check "waive (earlier untallied): names untallied round" err_contains "have no tally"

# 17. P1753: non-Claude chain IDs (DSH_SESSION_ID, CODEX_THREAD_ID) count rolling subsets.
newrepo r17d; many_files "$work/r17d"; cd "$work/r17d"
for i in 1 2 3 4 5; do
  DSH_SESSION_ID=dsh-chain-1 snap -- "src/f$i.ts" "src/f$((i + 1)).ts"
  case "$i" in
    4) check "DSH_SESSION_ID rolling chain: round 4 counted" err_has "$(round_line 4)"
       check "DSH_SESSION_ID rolling chain: exit 0 at round 4" rc_is 0 ;;
    5) check "DSH_SESSION_ID rolling chain: STOP at round 5 (P1766: no stop)" err_lacks "STOP:"
       check "DSH_SESSION_ID rolling chain: exit 3 at round 5 (P1766: 0)" rc_is 0 ;;
  esac
done
newrepo r17c; many_files "$work/r17c"; cd "$work/r17c"
for i in 1 2 3 4 5; do
  CODEX_THREAD_ID=codex-chain-1 snap -- "src/f$i.ts" "src/f$((i + 1)).ts"
  case "$i" in
    4) check "CODEX_THREAD_ID rolling chain: round 4 counted" err_has "$(round_line 4)"
       check "CODEX_THREAD_ID rolling chain: exit 0 at round 4" rc_is 0 ;;
    5) check "CODEX_THREAD_ID rolling chain: STOP at round 5 (P1766: no stop)" err_lacks "STOP:"
       check "CODEX_THREAD_ID rolling chain: exit 3 at round 5 (P1766: 0)" rc_is 0 ;;
  esac
done

# 18. Unreadable input path refuses exit 1.
newrepo r18; cd "$work/r18"
chmod 000 src/a.ts
if [[ -r src/a.ts ]]; then
  echo "skip unreadable input check: permissions not enforced (root?)"
else
  snap -- src/a.ts
  check "unreadable input: exit 1" rc_is 1
  check "unreadable input: empty stdout" stdout_is_empty
fi
chmod 644 src/a.ts
echo "=== Results: ${passed} passed, ${failed} failed ==="
exit "$failed"
