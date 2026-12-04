#!/usr/bin/env bash
# Canary for P1769: `git-ops.sh ship` resolves a clash made only of version lines in
# supabase/deploy-manifest.json, stops on every other clash, and lists likely clashes before
# it touches main. The resolver's own shapes are in scripts/test-manifest-merge.sh; this file
# covers what ship does around it.
#
# Usage: scripts/test-p1769-ship-manifest.sh [path/to/git-ops.sh [scenario ...]]
# Hermetic: every scenario builds its own repository under a temporary folder.
set -uo pipefail

if [[ -z "$( { ps -o lstart= -p $$ 2>/dev/null || true; } | tr -d '[:space:]' )" ]]; then
  echo "SKIP: ps cannot report process start times here (git-ops main.lock needs ps -o lstart); suite NOT run"
  exit 77
fi
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR GIT_PREFIX
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_AUTHOR_DATE GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL GIT_COMMITTER_DATE
unset MANIFEST_MERGE_TEST_CRASH MANIFEST_MERGE_TEST_CORRUPT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_EDITOR=true

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GIT_OPS_SRC="${1:-$SRC/scripts/git-ops.sh}"
shift || true
ONLY=" $* "
TMP="$(mktemp -d)" || exit 1
[ -n "$TMP" ] && [ -d "$TMP" ] || exit 1
TMP="$(cd "$TMP" && pwd -P)"
trap 'rm -rf "$TMP"' EXIT
M=supabase/deploy-manifest.json
PASS=0; FAIL=0; R=""; OUT=""; RC=0; NAME=""; FAKE=""
ok()  { PASS=$((PASS + 1)); echo "  ok   $NAME: $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  FAIL $NAME: $1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (wanted '$3', got '$2')"; fi; }
has() {
  if grep -qF -- "$2" <<<"$OUT"; then ok "$1"
  else bad "$1 (not in the output)"; printf '%s\n' "$OUT" | sed 's/^/       | /' | tail -25; fi
}
hasnt() { if grep -qF -- "$2" <<<"$OUT"; then bad "$1 (found '$2')"; else ok "$1"; fi; }

write_m() {  # write_m OUT PYTHON
  python3 -I - "$1" "$2" <<'PY'
import json, sys
d = {"prod": {"migrations": ["20260101000000", "20260102000000", "20260102000000"], "migrations_deployed_at": "2026-01-02T00:00:00Z"},
     "test": {"migrations": ["20260101000000", "20260103000000"], "migrations_deployed_at": "2026-01-02T00:00:00Z"}}
t, p = d["test"], d["prod"]
def add(*vs): t["migrations"] = sorted(t["migrations"] + list(vs))
exec(sys.argv[2])
open(sys.argv[1], "w").write(json.dumps(d, indent=2) + "\n")
PY
}
tests() { git -C "$R" show "${1:-main}:$M" | python3 -I -c "import json,sys; print(' '.join(v[2:8] for v in json.load(sys.stdin)['test']['migrations']))"; }
prod() { git -C "$R" show "$1:$M" | sed -n '/"prod"/,/^  }/p'; }
journal() {
  python3 -I -c "
import json
j = json.load(open('$R/.claude/worktrees/.ship-journal/p900.json'))
print(' '.join('landed' if c['landed_sha'] else 'pending' for c in j['commits']))"
}
unmerged() { git -C "$R" diff --name-only --diff-filter=U; }
paused() { if [ -f "$R/.git/CHERRY_PICK_HEAD" ]; then echo paused; else echo clear; fi; }
on() { git -C "$R" switch -q "$1"; }
save() { git -C "$R" add . >/dev/null && git -C "$R" commit -qm "$1"; }

# start NAME: is this scenario wanted? Then a fresh repo with a spec and a feature branch.
start() {
  NAME="$1"; WRAP=""
  if [ "$ONLY" != "  " ] && [[ "$ONLY" != *" $1 "* ]]; then return 1; fi
  R="$TMP/$1"
  mkdir -p "$R/scripts/lib" "$R/features/done/2026-04-22" "$R/supabase" "$R/.claude/worktrees"
  cp "$GIT_OPS_SRC" "$R/scripts/git-ops.sh"
  cp "$SRC/scripts/ship-gates.sh" "$R/scripts/"
  local f
  for f in gate-override.sh admin-close.sh worktree-changes.sh decisions-merge.py manifest-merge.py; do cp "$SRC/scripts/lib/$f" "$R/scripts/lib/"; done
  : > "$R/features/done/2026-04-22/.gitkeep"
  printf '.claude/\n__pycache__/\n' > "$R/.gitignore"
  printf -- '---\nstatus: qa\ntype: task\nrank: 1\ntags: [demo]\npipeline_ran: [fix]\n---\n# p900: Demo\n\nProblem: demo.\n\n## Done-When\n\n- [x] fixture criterion\n' > "$R/features/p900_demo.md"
  write_m "$R/$M" ''; echo base > "$R/shared.txt"
  git -C "$R" init -q; git -C "$R" symbolic-ref HEAD refs/heads/main
  git -C "$R" config user.email canary@example.com; git -C "$R" config user.name canary; git -C "$R" config commit.gpgsign false
  save seed
  git -C "$R" branch feature/p900-demo
  printf '{"type": "code", "pn": "p900", "branch": "feature/p900-demo", "sha": "%s", "timestamp": "%s", "issues_found": 0, "issues_fixed": 0}\n' \
    "$(git -C "$R" rev-parse HEAD)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$R/.git/.finish-reviewed"
  echo "== $1"
}
# The usual clash: the branch adds 0201 (and runs $1), main adds 0202 (and runs $2).
# $3 and $4 are shell commands run on each side before its commit.
usual() {
  on feature/p900-demo; write_m "$R/$M" "add('20260201000000'); ${1:-}"; [ -z "${3:-}" ] || ( cd "$R" && eval "$3" ); save "p900: branch"
  on main; write_m "$R/$M" "add('20260202000000'); ${2:-}"; [ -z "${4:-}" ] || ( cd "$R" && eval "$4" ); save "main change"
}
gitwrap() {  # gitwrap CODE: run CODE before every git that ship starts ($REAL is git, $FLAG a file)
  mkdir -p "$TMP/wrap-$NAME"
  printf '#!/bin/bash\nREAL=%q; FLAG=%q\n%s\nexec "$REAL" "$@"\n' "$(command -v git)" "$TMP/wrap-$NAME/flag" "$1" > "$TMP/wrap-$NAME/git"
  chmod +x "$TMP/wrap-$NAME/git"; WRAP="$TMP/wrap-$NAME:"
}
hook() { printf '#!/bin/bash\n%s\nexit 0\n' "$1" > "$R/.git/hooks/pre-commit"; chmod +x "$R/.git/hooks/pre-commit"; }
ship() {
  OUT="$(cd "$R" && PATH="$WRAP$PATH" bash scripts/git-ops.sh ship p900 "$@" 2>&1)"; RC=$?
  if grep -E '^(ship|git-ops|ship-check)[:[:space:]]' <<<"$OUT" | grep '[><|]' >/dev/null; then bad "redirect characters in the output"; fi
}
# The closing commit runs the hook too; every hook below acts only while a pick is paused.
IN_PICK='[ -f "$(git rev-parse --git-dir)/CHERRY_PICK_HEAD" ] || exit 0'
COUNT="$IN_PICK"'; echo pick >> "$(git rev-parse --git-common-dir)/pick-runs"'
runs() { wc -l < "$R/.git/pick-runs" 2>/dev/null | tr -d ' '; }
SWAP='sed -e "s/20260201000000/20260209000000/" supabase/deploy-manifest.json > m.tmp && mv m.tmp supabase/deploy-manifest.json && git add supabase/deploy-manifest.json'

# --- the safe shape ------------------------------------------------------------------------
if start resolves; then
  usual '' 'p["migrations"].append("20260202000000")' 'echo new > added.txt'
  hook "$COUNT"; before="$(prod main)"; ship
  check "ships without stopping" "$RC" 0
  check "the test list is the sorted union" "$(tests)" "260101 260103 260201 260202"
  check "prod is main's, byte for byte" "$(prod main)" "$before"
  check "the pre-commit hook ran on the resolved pick" "$(runs)" 1
  check "the commit's other file landed" "$(git -C "$R" show main:added.txt 2>/dev/null)" new
  has "says what it did" "ship: resolved $M"
  has "the early warning names the manifest" "    $M (ship resolves this only"
  hasnt "no rebase advice for the manifest alone" "Advice:"
fi

# --- refused shapes ------------------------------------------------------------------------
TS1='t["migrations_deployed_at"]="2026-02-01T00:00:00Z"'; TS2='t["migrations_deployed_at"]="2026-02-02T00:00:00Z"'
if start timestamp; then
  usual "$TS1" "$TS2"; ship
  check "stops" "$RC" 1
  check "the clash is still open" "$(unmerged)" "$M"
  check "nothing recorded" "$(journal)" pending
  has "says why" "not auto-resolved: a clash holds something other"
  has "advice: keep both sides" "Keep every version from BOTH sides"
  hasnt "never says to take a timestamp" "later"
  has "says where the minutes go" "that is the pre-commit tests for the files in this one commit"
  write_m "$R/$M" "add('20260201000000','20260202000000'); t['migrations_deployed_at']='2026-02-02T00:00:00Z'"; git -C "$R" add "$M"
  ship --resume
  check "a person's own resolution resumes first time" "$RC" 0
  check "it is what landed" "$(tests)" "260101 260103 260201 260202"
fi
if start otherclean; then
  usual "$TS1" "$TS2" 'echo new > added.txt'; ship
  has "advice shows when other files merged cleanly" "Keep every version from BOTH sides"
fi
if start twofiles; then
  usual '' '' 'echo branch > shared.txt' 'echo main > shared.txt'; ship
  check "stops" "$RC" 1
  check "both files are still open" "$(unmerged | tr '\n' ' ')" "shared.txt $M "
  hasnt "the resolver did not run" "resolved $M"
  has "the early warning lists the other file" "    shared.txt"
  has "with the advice" "do not merge main in"
  echo both > "$R/shared.txt"; git -C "$R" add shared.txt
  echo "HAND EDIT" >> "$R/$M"
  ship --resume
  check "--resume stops" "$RC" 1
  check "--resume did not run the resolver: the manifest is still open" "$(unmerged)" "$M"
  check "the hand edit survives" "$(tail -1 "$R/$M")" "HAND EDIT"
  hasnt "no second early warning" "trial merge"
fi

# --- the hook ------------------------------------------------------------------------------
if start hookrefuses; then
  usual; hook "$IN_PICK"'; [ -f "$(git rev-parse --git-common-dir)/refuse" ] && exit 1'; : > "$R/.git/refuse"
  ship
  check "stops" "$RC" 1
  has "says the resolution is staged" "was resolved and staged, but the commit failed"
  check "the pick is paused" "$(paused)" paused
  check "nothing is unmerged" "$(unmerged)" ""
  check "nothing recorded" "$(journal)" pending
  hasnt "no clash advice: nothing clashes any more" "Keep every version from BOTH"
  rm "$R/.git/refuse"; ship --resume
  check "--resume lands it" "$RC" 0
  check "with both versions" "$(tests)" "260101 260103 260201 260202"
  check "once" "$(git -C "$R" log --format=%s main | grep -c '^p900: branch$')" 1
fi
if start hookswaps; then
  usual; hook "$IN_PICK; $SWAP"; ship
  check "fails" "$RC" 1
  has "says the commit is on main" "ALREADY ON MAIN"
  has "names the manifest" "is not the content that was checked"
  has "says do not push" "Do not push, and do not mark it landed"
  check "nothing recorded" "$(journal)" pending
  check "not rolled back" "$(tests)" "260101 260103 260209 260202"
  rm "$R/.git/hooks/pre-commit"; ship --resume
  check "--resume does not record it" "$RC/$(journal)" "1/pending"
  has "--resume warns about the candidate" "is NOT what ship checked"
fi
if start hookadds; then
  usual; hook "$IN_PICK"'; echo x > "stray>|.txt"; git add .'; ship
  check "an odd name is cleaned" "$(grep -c 'stray??' <<<"$OUT")/$(grep '^    ' <<<"$OUT" | grep -c '[<>|]')" "1/0"
  check "fails" "$RC" 1
  has "names the file set" "a different set of files than was staged"
  check "nothing recorded" "$(journal)" pending
  rm "$R/.git/hooks/pre-commit"; ship --resume
  has "--resume warns about the candidate" "is NOT what ship checked"
fi

if start extracommit; then
  # Another session's commit right after the pick, with the same files: only its parent tells.
  usual
  printf '#!/bin/bash\n[ -f .git/extra-done ] && exit 0\n: > .git/extra-done\ngit update-ref HEAD "$(git commit-tree -p HEAD -m other "HEAD^{tree}")"\n' > "$R/.git/hooks/post-commit"
  chmod +x "$R/.git/hooks/post-commit"; ship
  check "another session's commit is not recorded as this one" "$RC/$(journal)" "1/pending"
  has "says so" "something other than this one commit"
fi

# --- killed while the hook runs -------------------------------------------------------------
# The hook stops its own ship and the git above it, after confirming what each process is:
# only this fixture's ship and a git process are ever signalled.
KILLER='#!/bin/bash
[ -f "$(git rev-parse --git-dir)/CHERRY_PICK_HEAD" ] || exit 0
sp="$(cat "$(git rev-parse --git-common-dir)/shippid")"
echo $$ > "$(git rev-parse --git-common-dir)/hookpid"
p=$PPID
case "$(ps -o command= -p "$sp")" in *"scripts/git-ops.sh ship p900"*) ;; *) exit 1 ;; esac
case "$(ps -o comm= -p "$p")" in *git) ;; *) exit 1 ;; esac
pp="$(ps -o ppid= -p "$p" | tr -d " ")"
kill -9 "$sp"
case "$(ps -o comm= -p "$pp")" in *git) kill -9 "$pp" ;; esac
kill -9 "$p"
exit 1'
killed() {
  usual '' '' 'echo new > added.txt'
  printf '%s\n' "$KILLER" > "$R/.git/hooks/pre-commit"; chmod +x "$R/.git/hooks/pre-commit"
  ( cd "$R" && bash -c 'echo $$ > .git/shippid; exec bash scripts/git-ops.sh ship p900' ) >/dev/null 2>&1
  # The hook dies last, a moment after its ship: wait for it, so no lock is removed under it.
  local n=0
  while [ -n "$(ps -o pid= -p "$(cat "$R/.git/hookpid")")" ] && [ "$n" -lt 100 ]; do sleep 0.1; n=$((n + 1)); done
  rm -f "$R/.git/index.lock" "$R/.claude/worktrees/main.lock" "$R/.git/hooks/pre-commit"
  check "fixture: killed with the pick paused, staged and recorded" \
    "$(paused)/$(unmerged)/$(journal)/$(grep -c manifest_blob "$R/.claude/worktrees/.ship-journal/p900.json")" "paused//pending/1"
}
if start killed; then
  killed; ship --resume
  check "--resume lands the recorded manifest" "$RC" 0
  check "with both versions" "$(tests)" "260101 260103 260201 260202"
fi
if start killedhook; then
  killed; hook "$IN_PICK; $SWAP"; ship --resume
  check "--resume still checks what lands" "$RC/$(journal)" "1/pending"
  has "says the commit is on main" "ALREADY ON MAIN"
fi
if start killedchanged; then
  killed; ( cd "$R" && eval "$SWAP" ); head="$(git -C "$R" rev-parse main)"
  ship --resume
  check "a changed manifest stops" "$RC" 1
  has "says it is different" "what is staged now is different"
  check "nothing committed" "$(git -C "$R" rev-parse main)/$(paused)" "$head/paused"
  ship --resume
  check "then it is accepted" "$RC" 0
  check "as the person left it" "$(tests)" "260101 260103 260209 260202"
fi

if start killedadds; then
  killed; echo x > "$R/stray.txt"; git -C "$R" add stray.txt; head="$(git -C "$R" rev-parse main)"; ship --resume
  check "a file staged by another session stops" "$RC" 1
  has "says which files are staged" "or which files are staged"
  check "nothing committed" "$(git -C "$R" rev-parse main)/$(paused)" "$head/paused"
  git -C "$R" reset -q HEAD -- stray.txt; ship --resume
  check "unstaged, it lands" "$RC" 0
  check "without the stray file" "$(git -C "$R" show main:stray.txt 2>/dev/null)" ""
fi
if start strayfixed; then
  # The way out it prints for a stray file, then the hook swaps the manifest: still checked.
  killed; echo x > "$R/stray.txt"; git -C "$R" add stray.txt; ship --resume
  git -C "$R" reset -q HEAD -- stray.txt; hook "$IN_PICK; $SWAP"; ship --resume
  check "what lands is still checked" "$RC/$(journal)" "1/pending"
  has "says the commit is on main" "ALREADY ON MAIN"
fi
if start acceptedchecked; then
  # A person's own resolution, accepted after the one stop, is checked like ship's own.
  killed; ( cd "$R" && eval "$SWAP" ); ship --resume
  hook "$IN_PICK"'; sed -e "s/20260209000000/20260208000000/" supabase/deploy-manifest.json > m.tmp && mv m.tmp supabase/deploy-manifest.json && git add supabase/deploy-manifest.json'; ship --resume
  check "what lands is checked against it" "$RC/$(journal)" "1/pending"
  has "says the commit is on main" "ALREADY ON MAIN"
fi
if start seenchanged; then
  killed; ( cd "$R" && eval "$SWAP" ); ship --resume; echo x > "$R/stray.txt"; git -C "$R" add stray.txt; ship --resume
  check "changed again since the stop: stops again" "$RC/$(journal)/$(paused)" "1/pending/paused"
  git -C "$R" reset -q HEAD -- stray.txt; ship --resume; ship --resume
  check "then their resolution is accepted" "$RC" 0
fi
if start seenblob; then
  killed; ( cd "$R" && eval "$SWAP" ); ship --resume
  ( cd "$R" && sed -e "s/20260209000000/20260208000000/" supabase/deploy-manifest.json > m.tmp && mv m.tmp supabase/deploy-manifest.json && git add supabase/deploy-manifest.json ); ship --resume
  check "the manifest changed again since the stop: stops again" "$RC/$(journal)/$(paused)" "1/pending/paused"
fi
if start emptied; then
  # While --resume commits, someone puts every file back and the hook fails.
  killed; hook "$IN_PICK"'; git reset -q HEAD -- .; git checkout -q HEAD -- .; rm -f added.txt; exit 1'; ship --resume
  check "an emptied pick is not recorded as done" "$RC/$(journal)" "1/pending"
  hasnt "never says ready" "Ready to push"
  rm "$R/.git/hooks/pre-commit"; ship --resume
  check "--resume stops on it" "$RC/$(journal)/$(paused)" "1/pending/paused"
  has "says it is different" "what is staged now is different"
  has "says the change would be lost" "NOTHING is staged now"
  has "says how to drop it on purpose" "--mark-landed"
fi
if start emptiedtwice; then
  killed; hook "$IN_PICK"'; git reset -q HEAD -- .; git checkout -q HEAD -- .; rm -f added.txt; exit 1'; ship --resume
  rm "$R/.git/hooks/pre-commit"; ship --resume; ship --resume
  check "asking again does not drop it" "$RC/$(journal)/$(paused)" "1/pending/paused"
  # The two ways out it prints: stage the files again, or drop the commit on purpose.
  sha="$(git -C "$R" rev-parse feature/p900-demo)"
  git -C "$R" cherry-pick --skip >/dev/null 2>&1; ship --mark-landed "$sha" "$(git -C "$R" rev-parse main)"; ship --resume
  check "dropped on purpose, ship goes on" "$RC" 0
fi
if start emptyskipfails; then
  # An empty pick whose --skip failed: --resume must still converge.
  usual '' 'add("20260201000000")'
  gitwrap '[ "$1" = cherry-pick ] && [ "$2" = --skip ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; exit 1; }'
  ship; check "fixture: stopped with the pick paused" "$RC/$(journal)/$(paused)" "1/pending/paused"
  ship --resume; check "--resume converges" "$RC" 0
fi
if start unstagededit; then
  killed; echo " " >> "$R/$M"; head="$(git -C "$R" rev-parse main)"; ship --resume
  check "an edit that was not staged stops, and is kept" "$RC/$(git -C "$R" rev-parse main)/$(tail -c 2 "$R/$M" | head -c 1)" "1/$head/ "
fi

# --- another session at the index while ship works ------------------------------------------
if start lostfile; then
  # The union is what main has; the pick's other file is unstaged while the resolver works.
  usual '' 'add("20260201000000")' 'echo new > added.txt'; mv "$R/scripts/lib/manifest-merge.py" "$R/scripts/lib/real.py"
  printf '%s' 'import os, subprocess, sys; subprocess.run(["git","reset","-q","HEAD","--","added.txt"]); os.remove("added.txt"); sys.exit(subprocess.run([sys.executable, "scripts/lib/real.py", sys.argv[1]]).returncode)' > "$R/scripts/lib/manifest-merge.py"
  save "racing resolver"; ship
  check "is not taken for an empty pick" "$RC/$(journal)" "1/pending"
  ship --resume; check "and --resume does not drop it" "$RC/$(journal)" "1/pending"
fi
if start foreignstaged; then
  # A file is staged between the clash and ship's first look at the index.
  usual; head="$(git -C "$R" rev-parse main)"
  gitwrap '[ "$1" = ls-files ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; echo x > stray.txt; "$REAL" add stray.txt; }'
  ship; check "stops, and nothing is committed" "$RC/$(journal)/$(git -C "$R" rev-parse main)" "1/pending/$head"
  has "names the reason" "what is staged is not what this commit changes"
fi
if start lostbefore; then
  # The pick's other file is unstaged between the clash and ship's first look at the index.
  usual '' '' 'echo new > added.txt'; head="$(git -C "$R" rev-parse main)"
  gitwrap '[ "$1" = ls-files ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" reset -q HEAD -- added.txt; rm -f added.txt; }'
  ship; check "stops, and nothing is committed" "$RC/$(journal)/$(git -C "$R" rev-parse main)" "1/pending/$head"
fi
if start lostresume; then
  # The same, and a person then resolves the manifest only: --resume stops and names the files.
  usual '' '' 'echo new > added.txt'
  gitwrap '[ "$1" = ls-files ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" reset -q HEAD -- added.txt; rm -f added.txt; }'
  ship; has "names the file that is missing" "    added.txt"
  write_m "$R/$M" "add('20260201000000','20260202000000')"; git -C "$R" add "$M"; ship --resume
  check "the incomplete commit does not land unseen" "$RC/$(journal)" "1/pending"
fi
if start contentswapped; then
  # The same moment, the same file, other content.
  usual '' '' 'echo new > added.txt'; head="$(git -C "$R" rev-parse main)"
  gitwrap '[ "$1" = ls-files ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; echo other > added.txt; "$REAL" add added.txt; }'
  ship; check "stops, and nothing is committed" "$RC/$(journal)/$(git -C "$R" rev-parse main)" "1/pending/$head"
fi
if start renamed; then
  # main renamed a file the branch edits: git stages the edit under the new name.
  on main; printf '%s\n' a b c d e f g h > "$R/shared.txt"; save "shared lines"; on feature/p900-demo; git -C "$R" rebase -q main
  usual '' '' 'sed -i.bak s/a/A/ shared.txt && rm shared.txt.bak' 'git mv shared.txt moved.txt'; ship
  check "a renamed file does not stop it" "$RC/$(git -C "$R" show main:moved.txt 2>/dev/null | head -1)" "0/A"
fi
if start deletedmanifest; then
  # A person resolves by deleting the manifest, next to another staged file: one stop, then accepted.
  killed; git -C "$R" rm -q -f supabase/deploy-manifest.json; ship --resume
  check "stops once" "$RC/$(journal)" "1/pending"; ship --resume
  check "then it is accepted" "$RC/$(git -C "$R" ls-tree --name-only main supabase/)" "0/"
fi
if start deletedchecked; then
  # The same, and the hook puts another manifest back: what lands is still checked.
  killed; git -C "$R" rm -q -f supabase/deploy-manifest.json; ship --resume
  hook "$IN_PICK"'; mkdir -p supabase; echo "{}" > supabase/deploy-manifest.json; git add supabase/deploy-manifest.json'; ship --resume
  check "what lands is checked" "$RC/$(journal)" "1/pending"
fi
if start emptiedask; then
  # The staged files are put back just before git is asked whether the pick is empty. Ship must
  # not ask at all when the checked list has files: without that, the wrapper below fires.
  usual '' '' 'echo new > added.txt'
  gitwrap '[ "$1 $2 $3 $4" = "diff --cached --quiet HEAD" ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" reset -q HEAD -- .; "$REAL" checkout -q HEAD -- .; rm -f added.txt; }'
  ship; check "lands with its file, and emptiness is never asked" "$([ -f "$TMP/wrap-$NAME/flag" ] && echo asked)/$RC/$(git -C "$R" show main:added.txt 2>/dev/null)" "/0/new"
fi
if start earlyempty; then
  # The same for a commit that changes the manifest only.
  usual
  gitwrap '[ "$1 $2" = "ls-files --unmerged" ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" checkout -q HEAD -- supabase/deploy-manifest.json; }'
  ship; check "never recorded without its version" "$([ -f "$TMP/wrap-$NAME/flag" ] && echo fired)/$RC/$(journal)" "fired/1/pending"
  ship --resume; check "trying again lands it" "$RC/$(git -C "$R" show "main:$M" | grep -c '"20260201000000"')" "0/1"
fi
if start binaryempty; then
  # A clash in a binary file is put back to main's. Git's trial tree of it is main's own tree.
  on main; printf 'a\000a' > "$R/b.bin"; save "binary"; on feature/p900-demo; git -C "$R" rebase -q main
  printf 'b\000b' > "$R/b.bin"; save "p900: branch binary"
  on main; printf 'c\000c' > "$R/b.bin"; save "main binary"
  gitwrap '[ "$1 $2" = "ls-files --unmerged" ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" checkout -q HEAD -- b.bin; }'
  ship; check "never recorded without its change" "$([ -f "$TMP/wrap-$NAME/flag" ] && echo fired)/$RC/$(journal)" "fired/1/pending"
fi
if start openresume; then
  # A crashed resolver left the clash open. Another session stages an answer while --resume runs.
  usual; echo 'import os; os._exit(9)' > "$R/scripts/lib/manifest-merge.py"; save "crashing resolver"
  ship; check "fixture: stopped with the clash open" "$RC/$(journal)/$(unmerged)" "1/pending/$M"
  python3 - "$R/.claude/worktrees/.ship-journal/p900.json" <<'PY'
import json, sys
j = json.load(open(sys.argv[1])); j["commits"][0]["manifest_blob"] = "unchecked"; json.dump(j, open(sys.argv[1], "w"))
PY
  gitwrap '[ "$1 $2" = "cherry-pick --continue" ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; echo "{}" > supabase/deploy-manifest.json; "$REAL" add supabase/deploy-manifest.json; }'
  head="$(git -C "$R" rev-parse main)"; ship --resume
  check "nothing unseen is committed" "$RC/$(journal)/$(git -C "$R" rev-parse main)" "1/pending/$head"
fi
if start earlyskipfails; then
  # The same, and the emptied pick cannot be cleared either: --resume must not take it for an answer.
  usual
  gitwrap '[ "$1 $2" = "ls-files --unmerged" ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" checkout -q HEAD -- supabase/deploy-manifest.json; }
[ "$1 $2" = "cherry-pick --skip" ] && exit 128'
  ship; check "stops with the pick paused" "$([ -f "$TMP/wrap-$NAME/flag" ] && echo fired)/$RC/$(journal)/$(paused)" "fired/1/pending/paused"
  WRAP=""; ship --resume; check "--resume does not drop it" "$RC/$(journal)" "1/pending"
  ship --resume; check "nor does asking again" "$RC/$(journal)" "1/pending"
  git -C "$R" cherry-pick --skip; ship --resume
  check "cleared by hand, it lands" "$RC/$(git -C "$R" show "main:$M" | grep -c '"20260201000000"')" "0/1"
fi
if start linkmode; then
  # The hook turns the staged manifest into a link with the same content.
  usual; hook "$IN_PICK"'; b=$(git rev-parse :0:supabase/deploy-manifest.json); git update-index --cacheinfo 120000,$b,supabase/deploy-manifest.json'
  ship; check "is not recorded" "$RC/$(journal)" "1/pending"; has "says why" "is not a plain file any more"
fi
if start embargoed; then
  # The same for a file the commit does change: its staged content is an embargoed spec.
  usual '' '' 'printf -- "---\ntype: task\n---\n# p901\n" > features/p901_x.md'; head="$(git -C "$R" rev-parse main)"
  gitwrap '[ "$1" = ls-files ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; printf -- "---\ntype: bug\ndisclosure: embargo\n---\n# p901\n" > features/p901_x.md; "$REAL" add features/p901_x.md; }'
  ship; check "stops, and nothing is committed" "$RC/$(journal)/$(git -C "$R" rev-parse main)" "1/pending/$head"
  has "names the reason" "what is staged is not what this commit changes"
fi
if start headmoves; then
  # Another session commits after ship verified the landing and before it records it. A second
  # commit that clashes in code keeps the journal readable.
  usual '' '' '' 'echo main > shared.txt'; on feature/p900-demo; echo branch > "$R/shared.txt"; save "p900: second"; on main
  gitwrap '[ "$1 $2" = "show -s" ] && [ "$4" != HEAD ] && [ -n "$("$REAL" log --format=%s -1 | grep "p900: branch")" ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" "$@"; "$REAL" update-ref HEAD "$("$REAL" commit-tree -p HEAD -m other "HEAD^{tree}")"; exit 0; }'
  ship
  rec="$(grep -hoE "\"landed_sha\": \"[0-9a-f]+\"" "$R/.claude/worktrees/.ship-journal/p900.json" | head -1 | cut -d'"' -f4)"
  check "fixture: the other commit landed" "$(git -C "$R" log --format=%s main | grep -c '^other$')" 1
  check "the commit recorded is the one checked" "$(git -C "$R" show -s --format=%s "${rec:-main}")" "p900: branch"
fi

if start emptiedlate; then
  # The staged files are put back after every check, just before git is asked whether the pick is empty.
  usual '' '' 'echo new > added.txt'
  gitwrap '[ "$1 $2" = "ls-files --unmerged" ] && [ -f .git/CHERRY_PICK_HEAD ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" reset -q HEAD -- .; "$REAL" checkout -q HEAD -- .; rm -f added.txt; }'
  ship; check "never recorded without its change" "$([ -f "$TMP/wrap-$NAME/flag" ] && echo fired)/$RC/$(journal)/$(paused)" "fired/1/pending/clear"
  has "says why" "nothing of it was staged any more"
  ship --resume; check "trying again lands it" "$RC/$(git -C "$R" show main:added.txt 2>/dev/null)/$(git -C "$R" show "main:$M" | grep -c '"20260201000000"')" "0/new/1"
fi
if start emptiedcommit; then
  # The same just before the commit.
  usual '' '' 'echo new > added.txt'
  gitwrap '[ "$1 $2" = "cherry-pick --continue" ] && [ ! -f "$FLAG" ] && { : > "$FLAG"; "$REAL" reset -q HEAD -- .; "$REAL" checkout -q HEAD -- .; rm -f added.txt; }'
  ship; check "is not recorded" "$RC/$(journal)" "1/pending"
  ship --resume; ship --resume; check "and asking again does not drop it" "$RC/$(journal)" "1/pending"
fi

# --- not ship's own clash --------------------------------------------------------------------
if start foreignrevert; then
  # Another session's revert is paused on a version clash; the branch touches nothing of it.
  on feature/p900-demo; echo feat > "$R/feat.txt"; save "p900: branch"
  on main; write_m "$R/$M" "t['migrations'].remove('20260103000000')"; save "main drops a version"
  drop="$(git -C "$R" rev-parse main)"
  write_m "$R/$M" "t['migrations'].remove('20260103000000'); add('20260104000000')"; save "main adds another"
  git -C "$R" revert --no-edit "$drop" >/dev/null 2>&1
  check "fixture: the revert is paused on the manifest" "$(unmerged)/$([ -f "$R/.git/REVERT_HEAD" ] && echo paused)" "$M/paused"
  head="$(git -C "$R" rev-parse main)"; ship
  check "nothing is recorded and nothing is committed" "$RC/$(journal)/$(git -C "$R" rev-parse main)" "1/pending/$head"
  check "the branch is kept" "$(git -C "$R" branch --list 'feature/p900-demo' | wc -l | tr -d ' ')" 1
  check "the other session's clash is untouched" "$(unmerged)" "$M"
fi
if start foreignpick; then
  # A cherry-pick -n from another session: a clash with no CHERRY_PICK_HEAD.
  on feature/p900-demo; echo feat > "$R/feat.txt"; save "p900: branch"
  git -C "$R" switch -qc other; write_m "$R/$M" "add('20260201000000')"; save other
  on main; write_m "$R/$M" "add('20260202000000')"; save "main change"
  git -C "$R" cherry-pick -n other >/dev/null 2>&1; echo "HAND EDIT" >> "$R/$M"; ship
  check "stops with the other session's clash untouched" "$RC/$(unmerged)/$(tail -1 "$R/$M")" "1/$M/HAND EDIT"
  check "no record is written" "$(grep -c manifest_blob "$R/.claude/worktrees/.ship-journal/p900.json")" 0
fi
if start switchedpick; then
  # While the resolver works, the paused pick becomes another commit's.
  usual; git -C "$R" branch other feature/p900-demo~0
  mv "$R/scripts/lib/manifest-merge.py" "$R/scripts/lib/real.py"
  printf '%s' 'import subprocess, sys; r = subprocess.run([sys.executable, "scripts/lib/real.py", sys.argv[1]]).returncode; g = subprocess.run(["git","rev-parse","main"], capture_output=True, text=True).stdout; open(".git/CHERRY_PICK_HEAD","w").write(g); sys.exit(r)' > "$R/scripts/lib/manifest-merge.py"
  save "switching resolver"; ship
  check "is not committed as this one" "$RC/$(journal)" "1/pending"
  has "says why" "no longer this pick"
fi
if start wrongcommit; then
  # The commit that lands carries another identity (files and manifest alike).
  usual; printf '#!/bin/bash\n[ -f .git/amended ] && exit 0\n: > .git/amended\ngit update-ref HEAD "$(git commit-tree -p HEAD^ -m "someone else" "HEAD^{tree}")"\n' > "$R/.git/hooks/post-commit"
  chmod +x "$R/.git/hooks/post-commit"; ship
  check "is not recorded" "$RC/$(journal)" "1/pending"
  has "says so" "the commit on main is not this one"
fi
if start resolveradds; then
  # Another session stages a file while the resolver works.
  usual; mv "$R/scripts/lib/manifest-merge.py" "$R/scripts/lib/real.py"
  printf '%s' 'import subprocess, sys; open("stray.txt","w").write("x"); subprocess.run(["git","add","stray.txt"]); sys.exit(subprocess.run([sys.executable, "scripts/lib/real.py", sys.argv[1]]).returncode)' > "$R/scripts/lib/manifest-merge.py"
  save "racing resolver"; head="$(git -C "$R" rev-parse main)"; ship
  check "is noticed before anything is committed" "$RC/$(journal)/$(git -C "$R" rev-parse main)" "1/pending/$head"
  has "names the reason" "other files were staged or unstaged meanwhile"
fi
if start resolverdies; then
  # ship's resolver stages its result and dies before ship hears of it.
  usual; mv "$R/scripts/lib/manifest-merge.py" "$R/scripts/lib/real.py"
  printf '%s' 'import os, subprocess, sys; subprocess.run([sys.executable, "scripts/lib/real.py", sys.argv[1]], capture_output=True); os._exit(9)' > "$R/scripts/lib/manifest-merge.py"
  save "dying resolver"; ship
  check "stops" "$RC/$(journal)/$(unmerged)" "1/pending/"
  has "says it is unchecked" "ship did NOT check it"
  hasnt "never says it still clashes" "The only clash is in"
  ship --resume
  check "--resume stops once" "$RC/$(journal)" "1/pending"
  ship --resume
  check "then accepts it" "$RC" 0
fi
if start stalerecord; then
  # The hook refused, the person aborted and ships again: the old record must not count.
  usual; hook "$IN_PICK"'; [ -f "$(git rev-parse --git-common-dir)/refuse" ] && exit 1'; : > "$R/.git/refuse"; ship
  git -C "$R" cherry-pick --abort; rm "$R/.git/refuse"
  rm "$R/scripts/lib/manifest-merge.py"; git -C "$R" commit -qam "no resolver"; ship --resume
  check "fixture: the pick stops for a person" "$RC/$(unmerged)" "1/$M"
  write_m "$R/$M" "add('20260201000000','20260202000000','20260203000000')"; git -C "$R" add "$M"; ship --resume
  check "their resolution resumes first time" "$RC" 0
fi

# --- broken resolver -----------------------------------------------------------------------
broken() {
  usual; printf '%s' "$1" > "$R/scripts/lib/manifest-merge.py"; git -C "$R" commit -qam "broken resolver"; ship
  check "stops" "$RC" 1; check "the clash is still open" "$(unmerged)" "$M"; check "nothing recorded" "$(journal)" pending
}
if start emptyresolver; then broken ''; has "not trusted" "what it resolved is not what is staged"; fi
if start crashresolver; then broken 'import os; os._exit(9)'; fi
if start lyingresolver; then
  broken 'print("blob " + "0" * 40)'; has "not trusted" "what it resolved is not what is staged"
fi
if start wrongblob; then
  # Stages something, but not what it says it checked.
  usual; printf '%s' 'import subprocess; subprocess.run(["git","checkout","-q","--ours","--","supabase/deploy-manifest.json"]); subprocess.run(["git","add","supabase/deploy-manifest.json"]); print("blob " + "0" * 40)' > "$R/scripts/lib/manifest-merge.py"
  git -C "$R" commit -qam "wrong resolver"; ship
  check "stops" "$RC" 1; check "nothing recorded" "$(journal)" pending; has "not trusted" "what it resolved is not what is staged"
  ship --resume
  check "--resume does not take it for a person's resolution" "$RC/$(journal)" "1/pending"
  has "says it is different" "what is staged now is different"
fi
if start noresolver; then
  usual; git -C "$R" rm -q scripts/lib/manifest-merge.py; git -C "$R" commit -qm "no resolver"; ship
  check "stops as before" "$RC" 1; check "the clash is still open" "$(unmerged)" "$M"
fi

# --- nothing to add ------------------------------------------------------------------------
if start empty; then
  usual '' 'add("20260201000000")'; ship
  check "ships" "$RC" 0
  check "no commit for it" "$(git -C "$R" log --format=%s main | grep -c '^p900: branch$')" 0
  has "named as recorded without a commit" "no new commit for"
  check "main's list is unchanged" "$(tests)" "260101 260103 260201 260202"
fi
if start listsame; then
  usual '' 'add("20260201000000")' 'echo new > added.txt'; hook "$COUNT"; ship
  check "ships" "$RC" 0
  check "the other file was committed" "$(git -C "$R" show main:added.txt 2>/dev/null)" new
  check "after the hook ran" "$(runs)" 1
fi

# --- rerere --------------------------------------------------------------------------------
if start rerere; then
  git -C "$R" config rerere.enabled true; git -C "$R" config rerere.autoupdate true
  usual; head="$(git -C "$R" rev-parse main)"
  git -C "$R" cherry-pick feature/p900-demo >/dev/null 2>&1
  write_m "$R/$M" "add('20260207000000')"; git -C "$R" add "$M"
  git -C "$R" cherry-pick --continue >/dev/null 2>&1
  git -C "$R" reset -q --hard "$head"
  git -C "$R" cherry-pick feature/p900-demo >/dev/null 2>&1
  check "fixture: git alone would stage the saved old answer" "$(git -C "$R" show ":0:$M" 2>/dev/null | grep -c 20260207000000)" 1
  git -C "$R" cherry-pick --abort; git -C "$R" reset -q --hard "$head"
  ship
  check "ships" "$RC" 0
  check "the saved answer did not land" "$(tests)" "260101 260103 260201 260202"
fi

# --- ship-check ----------------------------------------------------------------------------
chk() { OUT="$(cd "$R" && PATH="${1:+$1:}$PATH" bash scripts/git-ops.sh ship-check "${2:-p900}" 2>&1)"; RC=$?; }
# Every path and the content of every file, .git included.
snap() { ( cd "$R" && find . -print | LC_ALL=C sort; find . -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum ); }
fakegit() {  # a git whose merge-tree fails the way $1 says
  FAKE="$TMP/fake-$NAME"; mkdir -p "$FAKE"
  printf '#!/bin/bash\nfor a in "$@"; do [ "$a" = merge-tree ] && { %s; }; done\nexec %q "$@"\n' "$1" "$(command -v git)" > "$FAKE/git"
  chmod +x "$FAKE/git"
}
if start checkclash; then
  usual '' '' 'echo branch > shared.txt; echo x > "odd<name>|x.txt"' 'echo main > shared.txt; echo y > "odd<name>|x.txt"'
  before="$(snap)"; chk; after="$(snap)"
  check "exit 1" "$RC" 1
  has "lists the file" "    shared.txt"
  has "lists the manifest" "    $M (ship resolves this only in commits where nothing else clashes)"
  has "cleans an odd name" "    odd?name??x.txt"
  check "no redirect characters" "$(grep -c '[<>|]' <<<"$OUT")" 0
  has "says it can miss some" "can also miss clashes between single commits"
  has "advice" "rebase or squash feature/p900-demo onto main (do not merge main in)"
  has "advice: unit tests" "run the full unit tests"
  check "no file changed, objects included" "$([ "$before" = "$after" ] && echo same)" same
  git -C "$R" worktree add -q "$TMP/wt-$NAME" feature/p900-demo; before="$(snap)"
  OUT="$(cd "$TMP/wt-$NAME" && bash scripts/git-ops.sh ship-check p900 2>&1)"; check "works from a worktree" "$?" 1
  check "and changes nothing there" "$([ "$before" = "$(snap)" ] && echo same)" same
fi
if start checkclean; then
  on feature/p900-demo; echo n > "$R/n.txt"; save "p900: branch"; on main
  echo m > "$R/m.txt"; save "main change"
  before="$(snap)"; chk; after="$(snap)"
  check "exit 0" "$RC" 0; has "says clean" "is clean"
  check "no file changed" "$([ "$before" = "$after" ] && echo same)" same
fi
if start checkalternates; then
  usual '' '' 'echo branch > shared.txt' 'echo main > shared.txt'
  git clone -q --shared "$R" "$TMP/shared-clone" 2>/dev/null
  git -C "$TMP/shared-clone" branch -q feature/p900-demo origin/feature/p900-demo
  R="$TMP/shared-clone"; chk; check "works when objects live in another repository" "$RC" 1
fi
if start checkdriver; then
  # A configured merge driver is a program the trial would run inside the checkout.
  usual '' '' 'echo branch > shared.txt' 'echo main > shared.txt'
  echo 'shared.txt merge=x' > "$R/.git/info/attributes"; git -C "$R" config merge.x.driver 'touch driver-ran'
  chk; check "could not run, and nothing was written" "$RC/$(ls "$R/driver-ran" 2>/dev/null)" "2/"
fi
if start checkbad; then
  usual
  chk "" p901; check "no branch: exit 2" "$RC" 2
  chk "" nonsense; check "bad argument: exit 2" "$RC" 2
  git -C "$R" branch feature/p900-second; chk; check "two branches: exit 2" "$RC" 2; git -C "$R" branch -q -D feature/p900-second
  fakegit 'exit 1'; chk "$FAKE"; check "git exits 1 with no result: exit 2, not a clash" "$RC" 2; has "says so" "could not run"
  fakegit 'printf "fatal: nothing\0x\0"; exit 1'; chk "$FAKE"; check "git exits 1 with words: exit 2" "$RC" 2
  fakegit 'printf "%040d\0" 0; exit 1'; chk "$FAKE"; check "git exits 1 with no file: exit 2" "$RC" 2
  fakegit 'exit 128'; chk "$FAKE"; check "git fails: exit 2" "$RC" 2
  on main; git -C "$R" branch -q -m main other; chk; check "no main: exit 2" "$RC" 2
fi

# --- the trial never changes a ship ---------------------------------------------------------
outcome() {
  git -C "$R" log --format='%s' main; git -C "$R" rev-parse 'main^{tree}'; git -C "$R" ls-files -s; unmerged; paused
  python3 -I -c "
import json
j = json.load(open('$R/.claude/worktrees/.ship-journal/p900.json'))
print([(c['source_sha'], bool(c['landed_sha'])) for c in j['commits']], j['spec_closed'], j['branch_deleted'])"
}
if start sameship; then
  on feature/p900-demo; echo one > "$R/one.txt"; save "p900: one"
  usual; on feature/p900-demo; echo branch > "$R/shared.txt"; save "p900: shared"; on main; echo main > "$R/shared.txt"; save "main shared"
  cp -R "$R" "$TMP/sameship-2"
  ship; rc1=$RC; one="$(outcome)"; has "the trial ran" "trial merge of feature/p900-demo onto main clashes"
  check "fixture: one commit landed, one resolved, one clashed" "$(journal)/$(git -C "$R" show "main:$M" | grep -cE '"2026020[12]000000"')" "landed landed pending/2"
  R="$TMP/sameship-2"; fakegit '[[ "$*" == *--merge-base* ]] || exit 1'  # the trial only, not the pick's own tree
  OUT="$(cd "$R" && PATH="$FAKE:$PATH" bash scripts/git-ops.sh ship p900 2>&1)"; RC=$?
  check "a failed trial prints one line" "$(grep -c 'trial merge' <<<"$OUT")" 1
  has "that says nothing is affected" "Shipping is not affected"
  check "same exit code" "$RC" "$rc1"
  check "same commits, content and journal" "$(outcome)" "$one"
fi

echo "p1769 ship canary: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ] && [ "$PASS" -gt 0 ]
