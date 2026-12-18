#!/usr/bin/env bash
# P1886 canary: scripts/check-fn-deno-json.sh and its pre-commit wiring.
#
# The check reads the git INDEX (the deploy builds from the commit), refuses a deno.json problem the
# commit INTRODUCES (exit 1), warns on one the branch already had at HEAD (exit 3), and reports a check
# that could not run as exit 2. Every case runs the REAL script against a throwaway git repo holding
# the REAL supabase/functions tree as this checkout's index has it (gate 7d: controls mutate real
# files). The hook cases run the REAL P1886 block of scripts/pre-commit-checks.sh, from its marker to
# the next section header, under `set -e`.
#
# Not covered here (checked by hand in review, 2026-12-19): a real `git commit` through the symlinked
# hook in a worktree, and `git commit -a` / `git commit -- <path>` temporary indexes.
set -uo pipefail
ROOT="$(git rev-parse --show-toplevel)"
CHECK="$ROOT/scripts/check-fn-deno-json.sh"
TREE="$(git write-tree)"   # the caller's index as a tree object: during a commit, the commit's index
# Run from the hook, git exports GIT_INDEX_FILE (and may export more). Every fixture command below
# must touch only its own throwaway repo, never the commit in progress (P1273; same list as
# scripts/test-push-snapshot-pinning.sh).
unset GIT_INDEX_FILE GIT_PREFIX GIT_CONFIG_PARAMETERS \
      GIT_AUTHOR_DATE GIT_COMMITTER_DATE GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR \
      GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
export GIT_AUTHOR_NAME=canary GIT_AUTHOR_EMAIL=canary@example.invalid GIT_COMMITTER_NAME=canary GIT_COMMITTER_EMAIL=canary@example.invalid
FAILS=0; PASSES=0
ok()  { echo "  PASS  $1"; PASSES=$((PASSES+1)); }
bad() { echo "  FAIL  $1"; FAILS=$((FAILS+1)); }
mk() {  # mk <name> [--no-commit]: real functions tree, committed as the base (HEAD) unless --no-commit
  local r="$TMP/$1"; mkdir -p "$r"
  # checkout-index, not git archive: archive honours export-ignore and would hand us a different tree
  GIT_INDEX_FILE="$TMP/.idx-$1" git -C "$ROOT" read-tree "$TREE"
  GIT_INDEX_FILE="$TMP/.idx-$1" git -C "$ROOT" ls-files -z -- supabase/functions \
    | GIT_INDEX_FILE="$TMP/.idx-$1" git -C "$ROOT" checkout-index -z --stdin --prefix="$r/"
  ( cd "$r" && git init -q && git add supabase && { [ "${2:-}" = --no-commit ] || git commit -qm base --no-verify; } )
  echo "$r"
}
expect() {  # expect <name> <want exit> <repo> [args]
  local name="$1" want="$2" repo="$3"; shift 3
  LAST="$(cd "$repo" && bash "$CHECK" "$@" 2>&1)"; local rc=$?
  if [ "$rc" = "$want" ]; then ok "$name"; else bad "$name (exit $rc, wanted $want)"; printf '%s\n' "$LAST" | sed 's/^/        /'; fi
}
says() { case "$LAST" in *"$2"*) ok "$1";; *) bad "$1 (output lacks '$2')";; esac; }
FN=supabase/functions

echo "== check-fn-deno-json.sh"
R=$(mk real);      expect "real tree: passes" 0 "$R"
                   expect "real tree, --tree: passes" 0 "$R" --tree
                   expect "unknown argument: exit 2" 2 "$R" --bogus
R=$(mk fresh --no-commit); expect "no commits yet, real tree staged: passes" 0 "$R"
                   ( cd "$R" && git rm -q --cached $FN/support-agent/deno.json )
                   expect "no commits yet, a map left out: refused" 1 "$R"
R=$(mk unstaged);  ( cd "$R" && git rm -q --cached $FN/support-agent/deno.json )
                   expect "map on disk but removed from the index: refused" 1 "$R"; says "refusal names support-agent" "support-agent(missing deno.json)"
                   expect "same repo, --tree reads the disk copy: passes" 0 "$R" --tree
R=$(mk diskgone);  rm $R/$FN/support-agent/deno.json
                   expect "map in the index, deleted on disk only: index passes" 0 "$R"
                   expect "same repo, --tree: refused" 1 "$R" --tree
R=$(mk delonly);   ( cd "$R" && git rm -q $FN/call-push/deno.json )
                   expect "deletion-only commit: refused" 1 "$R"
R=$(mk wrong);     echo '{"imports":{}}' > $R/$FN/call-push/deno.json; ( cd "$R" && git add $FN/call-push/deno.json )
                   expect "map without importMap/lock: refused" 1 "$R"
R=$(mk extra);     echo '{"importMap":"../deno.json","lock":"../deno.lock","imports":{"jose":"npm:jose@1.0.0"}}' > $R/$FN/call-push/deno.json; ( cd "$R" && git add $FN/call-push/deno.json )
                   expect "map with an extra imports key (Deno would ignore importMap): refused" 1 "$R"
R=$(mk broken);    printf '{ not json' > $R/$FN/call-push/deno.json; ( cd "$R" && git add $FN/call-push/deno.json )
                   expect "malformed map: refused" 1 "$R"
R=$(mk newfn);     mkdir -p $R/$FN/brand-new; echo "export const x = 1;" > $R/$FN/brand-new/handler.ts; ( cd "$R" && git add $FN/brand-new/handler.ts )
                   expect "new folder without a map (the P1555 shape): refused" 1 "$R"
R=$(mk allgone);   ( cd "$R" && git ls-files -- "$FN/*deno.json" | xargs git rm -q --cached )
                   expect "every map deleted in one commit: refused" 1 "$R"
R=$(mk sharedgone); ( cd "$R" && git rm -q --cached $FN/deno.json )
                   expect "shared map removed from the index: refused" 1 "$R"
R=$(mk lockgone);  ( cd "$R" && git rm -q --cached $FN/deno.lock )
                   expect "shared lock removed from the index: refused" 1 "$R"
R=$(mk gitlink);  ( cd "$R" && git rm -q --cached $FN/call-push/deno.json && git update-index --add --cacheinfo "160000,$(git rev-parse HEAD),$FN/call-push/deno.json" )
                   expect "a non-blob at a function's deno.json: refused" 1 "$R"; says "refusal names call-push" "call-push(missing deno.json)"
                   n="$(printf '%s\n' "$LAST" | head -1 | tr ' ' '\n' | grep -c 'supabase/functions/')"
                   [ "$n" = 1 ] && ok "only call-push is named (the batch stream stayed in step)" || bad "batch stream out of step: $n folders named after a non-blob entry"
R=$(mk nlname);    mkdir -p "$R/$FN/zzz
"; touch "$R/$FN/zzz
/index.ts"; cp $R/$FN/call-push/deno.json "$R/$FN/zzz"; ( cd "$R" && git add $FN )
                   expect "folder name with a newline: refused, never matched to another blob" 1 "$R"
R=$(mk emptydir);  mkdir -p $R/$FN/leftover-empty
                   expect "--tree: an empty leftover folder is not a function" 0 "$R" --tree
R=$(mk dotdir);    mkdir -p $R/$FN/.vscode; echo '{}' > $R/$FN/.vscode/settings.json; ( cd "$R" && git add $FN/.vscode/settings.json )
                   expect "dot-folder is not a function: passes" 0 "$R"
# Inherited: the base commit (HEAD) already lacks support-agent's map, as on a branch cut before the fix.
R=$(mk inherit);   ( cd "$R" && git rm -q $FN/support-agent/deno.json && git commit -qm "pre-fix branch" --no-verify && echo docs > README.md && git add README.md )
                   expect "problem the branch already had: warning, exit 3" 3 "$R"; says "warning names the rebase remedy" "Rebase onto main"
                   ( cd "$R" && git rm -q $FN/call-push/deno.json )
                   expect "inherited problem plus a new one: refused" 1 "$R"
# Could not run: a git that fails inside the python pass must exit 2, never 1.
mkdir -p "$TMP/shim"; REALGIT="$(command -v git)"
printf '#!/bin/sh\ncase "$*" in *cat-file*) echo boom >&2; exit 128;; esac\nexec "%s" "$@"\n' "$REALGIT" > "$TMP/shim/git"; chmod +x "$TMP/shim/git"
R=$(mk shim);      LAST="$(cd "$R" && PATH="$TMP/shim:$PATH" bash "$CHECK" 2>&1)"; rc=$?
                   [ "$rc" = 2 ] && ok "git failure inside the check: exit 2 (not a refusal)" || { bad "git failure inside the check: exit $rc, wanted 2"; printf '%s\n' "$LAST" | sed 's/^/        /'; }

echo "== pre-commit-checks.sh P1886 block"
BLOCK="$TMP/block.sh"
awk '/^# P1886: every edge function folder/{on=1} /^# Strategy-doc integrity/{exit} on{print}' "$ROOT/scripts/pre-commit-checks.sh" > "$BLOCK"
if ! grep -q 'check-fn-deno-json.sh' "$BLOCK"; then bad "P1886 block not found in pre-commit-checks.sh"; else
  hook() {  # hook <repo> [pcc path] [extra PATH] -> "errors=N warnings=M"
    ( cd "$1" && PATH="${3:-}$PATH" RED= GREEN= YELLOW= NC= ERRORS=0 WARNINGS=0 STAGED_FILES="" _pcc_self="${2:-$ROOT/scripts/pre-commit-checks.sh}" \
        bash -ec ". '$BLOCK'; echo errors=\$ERRORS warnings=\$WARNINGS" ) 2>&1 | tail -1
  }
  hexpect() { [ "$3" = "$2" ] && ok "hook: $1 ($3)" || bad "hook: $1: got '$3', wanted '$2'"; }
  hexpect "real tree passes" "errors=0 warnings=0" "$(hook "$(mk h1)")"
  R=$(mk h2); ( cd "$R" && git rm -q $FN/call-push/deno.json )
  hexpect "deletion-only commit refused (STAGED_FILES empty)" "errors=1 warnings=0" "$(hook "$R")"
  R=$(mk h3); ( cd "$R" && git rm -q $FN/support-agent/deno.json && git commit -qm pre-fix --no-verify && echo d > README.md && git add README.md )
  hexpect "inherited problem warns, commit goes through" "errors=0 warnings=1" "$(hook "$R")"
  hexpect "check could not run warns" "errors=0 warnings=1" "$(hook "$(mk h4)" "" "$TMP/shim:")"
  mkdir -p "$TMP/nohook"; : > "$TMP/nohook/pre-commit-checks.sh"
  hexpect "missing check script warns" "errors=0 warnings=1" "$(hook "$(mk h5)" "$TMP/nohook/pre-commit-checks.sh")"
fi
echo; echo "$PASSES passed, $FAILS failed"; exit $(( FAILS > 0 ))
