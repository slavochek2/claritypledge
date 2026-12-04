#!/usr/bin/env bash
# Hermetic tests for P1634 slice 1: scripts/spec_review_stamp.py. Throwaway git repo only.
# Usage: bash scripts/test-p1634-spec-review-stamp.sh   (exit 0 = all pass)
set -uo pipefail
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR
# P1734: tally enforced; every accepted stamp is preceded by a tally of its snapshot.
export CLAUDE_CODE_SESSION_ID=t-legacy-suite-p1634
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
H="${STAMP_HELPER:-$SCRIPT_DIR/spec_review_stamp.py}"
RR="$SCRIPT_DIR/review_receipt.py"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# The stamped specs live in a git repo so they can be snapshotted (snapshot refuses files outside one).
SR="$TMP/srepo"; mkdir -p "$SR"; git -C "$SR" init -q
PROMPT_F="$TMP/prompt.md"; echo "review" > "$PROMPT_F"
tally_spec() { # <snapshot> <valid evidence...> ; slot ok only where an evidence file of that vendor is passed
  local s="$1"; shift; local g='skipped (suite)' o='skipped (suite)' c='skipped (suite)' e v
  for e in "$@"; do
    v="$(sed -n '1s/^ASK-MODEL: vendor=\([a-z]*\).*/\1/p' "$e")"
    case "$v" in gemini) g=ok ;; openrouter) o=ok ;; codex) c=ok ;; esac
  done
  python3 "$RR" tally --snapshot "$s" --kind spec --prompt-file "$PROMPT_F" --reviewer "gemini=$g" \
    --reviewer "glm=$o" --reviewer "codex=$c" --reviewer 'opus=not triggered' --evidence "$@" --no-defects >/dev/null
}
PASS=0; FAIL=0
check() { if [[ "$2" == "$3" ]]; then echo "  PASS: $1"; PASS=$((PASS+1)); else echo "  FAIL: $1 (expected '$2', got '$3')"; FAIL=$((FAIL+1)); fi; }
rc() { local a=0; "$@" >/dev/null 2>&1 || a=$?; echo "$a"; }
# P1734: with a session id, a stamp with no reviewed tally is refused too, so a refusal case would
# still exit 1 with its own rule deleted. rcr reports which refusal answered.
rcr() { local a=0 e; e="$("$@" 2>&1 >/dev/null)" || a=$?
  case "$e" in *"--snapshot is required"*|*"not a reviewed tally"*|*"no tally"*) echo "masked-by-tally:$a" ;; *) echo "$a" ;; esac; }
hs() { python3 "$H" hash "$1"; }
S="$SR/s.md"
mk() { printf -- '---\nstatus: draft\ndisclosure: public\n---\n# T\n- [ ] one   \n- [ ] two\nbody word alpha\n' > "$1"; }
ev() { printf 'ASK-MODEL: vendor=%s requested=x served=x verified=served effort=unsupported exit=0\nf\n' "$2" > "$1"; }

mk "$S"; base="$(hs "$S")"
echo "[hash]"
sed -i.bak 's/status: draft/status: done/' "$S"; check "ignores frontmatter edit" "$base" "$(hs "$S")"
mk "$S"; sed -i.bak 's/- \[ \] one/- [x] one/' "$S"; check "ignores ticking a box" "$base" "$(hs "$S")"
mk "$S"; sed -i.bak 's/alpha/beta/' "$S"; check "changes on body word" "no" "$([[ "$base" == "$(hs "$S")" ]] && echo yes || echo no)"
mk "$S"; sed -i.bak 's/body word alpha/body word [x] alpha/' "$S"
a="$(hs "$S")"; mk "$S"; sed -i.bak 's/body word alpha/body word [ ] alpha/' "$S"
check "mid-line [x] changes hash" "no" "$([[ "$a" == "$(hs "$S")" ]] && echo yes || echo no)"
mk "$S"; printf -- '---\nstatus: draft\ndisclosure: public\n---\r\n# T\r\n- [ ] one   \r\n- [ ] two\r\nbody word alpha\r\n' > "$TMP/crlf.md"
check "CRLF normalized" "$base" "$(hs "$TMP/crlf.md")"
# P1785: an owed browser check is added and ticked by /dev and /fix during the build; it must not
# make the spec review stale. Only inside a completion section (gate 2.5's scope), with its wrapped
# or nested continuation lines. Any OTHER change still changes the hash (controls).
# mkd: a completion section followed by a later section, so "outside" and "after" are both testable.
# $2 is spliced in at the end of the Done-When list.
mkd() { local x="$2"; [[ -n "$x" ]] && x+=$'\n'; printf -- '---\nstatus: draft\n---\n# T\n## Solution\nuse RLS\n## Done-When\n- [ ] one\n%s## Notes\ntail\n' "$x" > "$1"; }
dif() { [[ "$1" == "$(hs "$2")" ]] && echo same || echo changed; }
mkd "$S" ''; dbase="$(hs "$S")"
mkd "$S" '- [ ] Browser check owed: /events/x in signed-in host view — no Open chat'
check "ignores an added owed browser check" same "$(dif "$dbase" "$S")"
mkd "$S" '- [x] Browser check owed: /events/x in signed-in host view — no Open chat; seen 12:01, /tmp/s.png'
check "ignores a ticked owed check with evidence" same "$(dif "$dbase" "$S")"
mkd "$S" '  * [X] Browser check owed: / in mobile 390px — CTA wraps cleanly'
check "ignores an owed check in any box form" same "$(dif "$dbase" "$S")"
mkd "$S" '+ [ ] Browser check owed: / in mobile 390px — CTA wraps cleanly'
check "ignores a + bullet owed check (gate 2.5 bullet set)" same "$(dif "$dbase" "$S")"
mkd "$S" "$(printf -- '- [ ] Browser check owed: /events/x in host view — Open chat is gone\n      on both desktop and mobile viewports')"
check "ignores a wrapped owed check's continuation line" same "$(dif "$dbase" "$S")"
mkd "$S" "$(printf -- '- [x] Browser check owed: /events/x in host view — no Open chat\n  - seen as host 15:40, /tmp/s.png')"
check "ignores a sub-bullet nested under an owed check" same "$(dif "$dbase" "$S")"
printf -- '---\nstatus: draft\n---\n# T\n## Solution\nuse RLS\n### Acceptance Criteria (revised)\n- [ ] one\n- [ ] Browser check owed: / in host view — x\n' > "$S"
printf -- '---\nstatus: draft\n---\n# T\n## Solution\nuse RLS\n### Acceptance Criteria (revised)\n- [ ] one\n' > "$TMP/ac.md"
check "a renamed, deeper completion heading still counts" "$(hs "$TMP/ac.md")" "$(hs "$S")"
mkd "$S" '- [ ] Something else owed: /events/x'
check "a different new box still changes hash" changed "$(dif "$dbase" "$S")"
mkd "$S" 'Browser check owed: prose mention, not a box'
check "owed phrase outside a box still changes hash" changed "$(dif "$dbase" "$S")"
mkd "$S" "$(printf -- '- [ ] Browser check owed: / in host view — x\n- [ ] RLS check dropped')"
check "a box after an owed check (same indent) still changes hash" changed "$(dif "$dbase" "$S")"
mkd "$S" "$(printf -- '- [ ] Browser check owed: / in host view — x\n\n  indented text after a blank line')"
check "a blank line ends an owed check's continuation" changed "$(dif "$dbase" "$S")"
printf -- '---\nstatus: draft\n---\n# T\n## Solution\nuse RLS\n- [ ] Browser check owed: drop RLS\n## Done-When\n- [ ] one\n## Notes\ntail\n' > "$S"
check "an owed box outside a completion section still changes hash" changed "$(dif "$dbase" "$S")"
printf -- '---\nstatus: draft\n---\n# T\n## Solution\nuse RLS\n## Done-When\n- [ ] one\n## Notes\ntail\n- [ ] Browser check owed: after the section\n' > "$S"
check "the completion section closes at the next same-level heading" changed "$(dif "$dbase" "$S")"
# Round 2 review: a '# comment' inside a code fence is not a heading, a checkbox nested under an
# owed box is a criterion, + boxes normalize like - and *, and tab indents compare as columns.
fz() { printf -- '---\nstatus: draft\n---\n# T\n## Done-When\n- [ ] one\n```bash\n# check RLS\nrun it\n```\n%s## Notes\ntail\n' "$1" > "$2"; }
fz '' "$TMP/fz0.md"; fz $'- [ ] Browser check owed: / in host view — x\n' "$S"
check "a # comment inside a fence does not close the section" "$(hs "$TMP/fz0.md")" "$(hs "$S")"
printf -- '---\nstatus: draft\n---\n# T\n## Solution\n```bash\n# Acceptance criteria\n```\n- [ ] Browser check owed: in the solution\n## Done-When\n- [ ] one\n' > "$S"
printf -- '---\nstatus: draft\n---\n# T\n## Solution\n```bash\n# Acceptance criteria\n```\n## Done-When\n- [ ] one\n' > "$TMP/fz1.md"
check "a fenced '# Acceptance criteria' does not open a section" changed "$(dif "$(hs "$TMP/fz1.md")" "$S")"
mkd "$S" "$(printf -- '- [ ] Browser check owed: / in host view — x\n  - [ ] Admin bypasses rate limit')"
check "a checkbox nested under an owed check still changes hash" changed "$(dif "$dbase" "$S")"
mkd "$S" '+ [ ] two'; pa="$(hs "$S")"; mkd "$S" '+ [x] two'
check "ticking a + box does not change hash" "$pa" "$(hs "$S")"
mkd "$S" "$(printf -- '  - [ ] Browser check owed: / in host view — x\n\ton both viewports')"
check "a tab-indented continuation is skipped" same "$(dif "$dbase" "$S")"

echo "[check]"
mk "$S"; check "missing" "missing" "$(python3 "$H" check "$S")"; check "missing exit" 1 "$(rc python3 "$H" check "$S")"
mk "$S"; S1="$(python3 "$RR" snapshot -- "$S")"; sleep 1
ev "$TMP/g" gemini; ev "$TMP/o" openrouter
tally_spec "$S1" "$TMP/g" "$TMP/o"
mk "$S"; out="$(python3 "$H" write "$S" --evidence "$TMP/g" --evidence "$TMP/o" --snapshot "$S1")"
check "write prints current" current "$out"
check "write then check current" current "$(python3 "$H" check "$S")"; check "current exit" 0 "$(rc python3 "$H" check "$S")"
check "vendors recorded sorted" 1 "$(grep -c '^spec_review_vendors: \[gemini, openrouter\]$' "$S")"
sed -i.bak 's/alpha/beta/' "$S"; check "changed" changed "$(python3 "$H" check "$S")"; check "changed exit" 1 "$(rc python3 "$H" check "$S")"
check "unreadable exit" 2 "$(rc python3 "$H" check "$TMP/nope.md")"
printf 'no frontmatter\n' > "$TMP/nf.md"; check "no frontmatter exit" 2 "$(rc python3 "$H" check "$TMP/nf.md")"

echo "[write preserves bytes]"
mk "$S"; cp "$S" "$TMP/before"; python3 "$H" write "$S" --evidence "$TMP/g" --snapshot "$S1" >/dev/null
check "only the two lines differ" "" "$(diff "$TMP/before" "$S" | grep '^[<>]' | grep -v 'spec_review_' )"
check "replace keeps single stamp" 2 "$(python3 "$H" write "$S" --evidence "$TMP/g" --snapshot "$S1" >/dev/null; grep -c '^spec_review_' "$S")"

echo "[write refusals]"
mk "$S"; cp "$S" "$TMP/before"
printf 'ASK-MODEL: vendor=gemini requested=x served=x verified=served effort=x exit=1\n' > "$TMP/fail"
printf 'ASK-MODEL: vendor=gemini requested=x served=y verified=MISMATCH effort=x exit=0\n' > "$TMP/mm"
: > "$TMP/empty"
printf 'ASK-MODEL: vendor=openrouter requested=vendor=gemini served=x verified=served effort=x exit=0\n' > "$TMP/late"
printf 'ASK-MODEL: requested=x vendor=gemini served=x verified=served effort=x exit=0\n' > "$TMP/late2"
for c in "o:$TMP/o" "failed run:$TMP/fail" "MISMATCH:$TMP/mm" "empty:$TMP/empty" "vendor later in line:$TMP/late" "vendor not first field:$TMP/late2"; do
  n="${c%%:*}"; f="${c#*:}"
  check "refuse $n" 1 "$(rcr python3 "$H" write "$S" --evidence "$f")"
done
check "refusal wrote nothing" "" "$(cmp "$TMP/before" "$S" 2>&1)"
check "refusal names what was seen" 1 "$(python3 "$H" write "$S" --evidence "$TMP/o" 2>&1 >/dev/null | grep -c 'vendor=openrouter')"
check "no evidence refused" 1 "$(rcr python3 "$H" write "$S")"
check "accept gemini+openrouter" 0 "$(rc python3 "$H" write "$S" --evidence "$TMP/g" --evidence "$TMP/o" --snapshot "$S1")"

echo "[glm-allowed]"
R="$TMP/repo"; mkdir -p "$R/features"; git -C "$R" init -q -b main
git -C "$R" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
P="$R/features/p1.md"
fm() { printf -- '---\nstatus: draft\n%s---\nbody\n' "$2" > "$1"; }   # fm file 'disclosure: x\n'
commit() { git -C "$R" add features/p1.md; git -C "$R" -c user.email=t@t -c user.name=t commit -q -m c; }
ga() { python3 "$H" glm-allowed "$P" 2>&1 | head -1; }
gx() { rc python3 "$H" glm-allowed "$P"; }
fm "$P" 'disclosure: public
'; check "uncommitted public on main" allowed "$(ga)"; check "exit 0" 0 "$(gx)"
git -C "$R" checkout -q -b feat; check "uncommitted public on branch" "skip" "$(ga | cut -c1-4)"; check "skip exit" 1 "$(gx)"
git -C "$R" checkout -q main
fm "$P" 'disclosure: embargo
'; check "uncommitted embargo on main" skip "$(ga | cut -c1-4)"
fm "$P" 'tags: [a]
'; check "no disclosure value" skip "$(ga | cut -c1-4)"
fm "$P" 'disclosure: embargo
'; commit; fm "$P" 'disclosure: public
'; check "committed embargo, working public" skip "$(ga | cut -c1-4)"
fm "$P" 'disclosure: public
'; commit; fm "$P" 'disclosure: embargo
'; check "committed public, working embargo" skip "$(ga | cut -c1-4)"
fm "$P" 'disclosure: public
'; check "committed public both" allowed "$(ga)"
git -C "$R" checkout -q -b feat2; check "committed public both, on branch" allowed "$(ga)"

# review round 1 (P1634): missing argument, real evidence header, inline comment, undecodable bytes
check "no spec arg exits 2" 2 "$(rc python3 "$H" check)"
C="$TMP/comment.md"; printf -- '---\ndisclosure: public   # public | embargo\n---\nbody\n' > "$C"
C_REPO="$TMP/crepo"; git init -q -b main "$C_REPO"; git -C "$C_REPO" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init; cp "$C" "$C_REPO/c.md"
check "inline comment on disclosure reads as public" allowed "$(python3 "$H" glm-allowed "$C_REPO/c.md")"
B="$TMP/bad.md"; printf -- '---\ndisclosure: public\n---\n\xff\xfe\n' > "$B"
check "undecodable working copy fails closed" 1 "$(rc python3 "$H" glm-allowed "$B")"
RS="$SR/real.md"; printf -- '---\nstatus: week\n---\nbody\n' > "$RS"; S2="$(python3 "$RR" snapshot -- "$RS")"; sleep 1
RG="$TMP/realg"; printf 'ASK-MODEL: vendor=gemini requested=gemini-4-argon served=gemini-4-argon verified=served effort=unsupported exit=0\nfindings\n' > "$RG"
RC="$TMP/realc"; printf 'ASK-MODEL: vendor=codex requested=gpt-6.1-sol verified=accepted-only effort=low exit=0\nx\n' > "$RC"
tally_spec "$S2" "$RG" "$RC"
check "real gemini header stamps" current "$(python3 "$H" write "$RS" --evidence "$RG" --snapshot "$S2")"
check "real codex header stamps" current "$(python3 "$H" write "$RS" --evidence "$RC" --snapshot "$S2")"

echo "=== Results: $PASS passed, $FAIL failed ==="
[[ $FAIL -eq 0 ]]
