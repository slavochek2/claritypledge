#!/usr/bin/env bash
# Canary for scripts/built-not-live.py: a temp repo with one branch per case. Prints PASS/FAIL, exits 1 on any failure.
set -uo pipefail
TOOL="${BUILT_NOT_LIVE:-$(cd "$(dirname "$0")" && pwd)/built-not-live.py}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
cd "$T" || exit 1
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
git init -q -b main; git config core.hooksPath /dev/null; mkdir -p features src
ci() { git add features src; git commit -q -m "$1"; }
spec() { # file pn status pipeline boxes
  printf -- '---\nstatus: %s\npipeline_ran: [%s]\n---\n\n# %s: Title of %s\n\n## Problem\n- [ ] not a completion box\n\n## Done-When\n%b\n' "$3" "$4" "P${2#p}" "$2" "$5" > "$1"; }
echo a > src/a
for p in p9001 p9002 p9003; do spec features/${p}_x.md $p week create-spec '- [ ] a'; done
spec features/p9004_x.md p9004 backlog create-spec '- [ ] a'
ci base
work() { # branch pn pipeline boxes
  git checkout -q -b "$1" main; spec "features/$2_x.md" "$2" in-progress "$3" "$4"; echo "$1" > "src/$2"; ci "feat($2): work"; git checkout -q main; }
work feature/p9001-story-mockups p9001 'create-spec, dev' '- [x] done\n- [ ] privacy text approved'   # main says not started
work fix/p9002-video p9002 'create-spec, fix' '- [x] done'
work feature/p9003-only-a-spec p9003 'create-spec' '- [ ] a'
work feature/p9004-parked p9004 'create-spec, dev' '- [ ] a'
work feature/p9005-landed-no-spec p9005 'create-spec, dev' '- [ ] a'
work feature/p9006-closed p9006 'create-spec, dev' '- [x] a'
git branch backup/p9001-copy feature/p9001-story-mockups
echo live > src/z; ci "fix(p9005): landed another way"
CLOSED=features/done; mkdir -p "$CLOSED"; spec "$CLOSED/p9006_x.md" p9006 all-done 'create-spec, dev, ship' '- [x] a'; ci "a closed spec"
fail=0
ok() { if eval "$2"; then echo "PASS $1"; else echo "FAIL $1"; fail=1; fi; }
NOW=$(( $(date +%s) + 7*86400 + 60 ))
out="$(python3 "$TOOL" --now "$NOW")"; rc=$?
ok "exit 0" '[ $rc = 0 ]'
ok "built work is listed though main's spec says not started" 'grep -q "^BUILT	p9001	feature/p9001-story-mockups	-	7	1	2	P9001: Title of p9001$" <<<"$out"'
ok "its open box is named, and only completion boxes count" 'grep -q "^    open: privacy text approved$" <<<"$out" && ! grep -q "not a completion box" <<<"$out"'
ok "a finished fix with no open box is listed" 'grep -q "^BUILT	p9002	.*	0	1	" <<<"$out"'
ok "a spec that was never built is not" '! grep -q p9003 <<<"$out"'
ok "work parked in the backlog is not" '! grep -q p9004 <<<"$out"'
ok "a fix that landed without a spec is not" '! grep -q p9005 <<<"$out"'
ok "closed work is not" '! grep -q p9006 <<<"$out"'
ok "a backup branch is not" '! grep -q backup/ <<<"$out"'
ok "work touched today is not waiting" '[ "$(python3 "$TOOL")" = "BUILT none" ]'
mkdir "$T/empty"; (cd "$T/empty" && GIT_DIR="$T/empty/none" python3 "$TOOL" >/dev/null 2>&1); erc=$?
ok "an unreadable repo is exit 2, never 'none'" '[ $erc = 2 ]'
exit $fail
