#!/usr/bin/env bash
# P1886: scripts/check-fn-deno-json.sh refuses an edge function folder without the standard deno.json,
# reading the git INDEX (the deploy builds from the commit, not the disk), and pre-commit runs it on
# every commit, deletion-only commits included.
# Runs the REAL script against a throwaway git repo holding a copy of the REAL supabase/functions tree
# (gate 7d: controls mutate real files). Each refusal case is a control that must exit 1.
set -uo pipefail
ROOT="$(git rev-parse --show-toplevel)"
CHECK="$ROOT/scripts/check-fn-deno-json.sh"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
FAILS=0
expect() {  # expect <name> <want exit> <repo> [args]
  local name="$1" want="$2" repo="$3"; shift 3
  out="$(cd "$repo" && bash "$CHECK" "$@" 2>&1)"; rc=$?
  if [ "$rc" = "$want" ]; then echo "  PASS  $name"; else echo "  FAIL  $name (exit $rc, wanted $want)"; printf '%s\n' "$out" | sed 's/^/        /'; FAILS=$((FAILS+1)); fi
  LAST="$out"
}
mk() {  # a fresh repo with the real functions tree, everything staged
  local r="$TMP/$1"; mkdir -p "$r/supabase"; cp -R "$ROOT/supabase/functions" "$r/supabase/"
  ( cd "$r" && git init -q && git add supabase ) ; echo "$r"
}
R=$(mk real);   expect "real tree, all staged: passes" 0 "$R"
                expect "real tree, --tree mode: passes" 0 "$R" --tree
R=$(mk unstaged); ( cd "$R" && git rm -q --cached supabase/functions/support-agent/deno.json )
                expect "deno.json on disk but not staged: refused (index is what deploys)" 1 "$R"
                case "$LAST" in *support-agent*) echo "  PASS  refusal names support-agent";; *) echo "  FAIL  refusal does not name support-agent"; FAILS=$((FAILS+1));; esac
                expect "same repo, --tree mode sees the disk copy: passes" 0 "$R" --tree
R=$(mk diskgone); rm "$R/supabase/functions/support-agent/deno.json"
                expect "staged but deleted on disk: index mode passes" 0 "$R"
                expect "staged but deleted on disk: --tree refuses" 1 "$R" --tree
R=$(mk wrong);  echo '{"imports":{}}' > "$R/supabase/functions/call-push/deno.json"; ( cd "$R" && git add supabase/functions/call-push/deno.json )
                expect "map without importMap/lock: refused" 1 "$R"
R=$(mk broken); printf '{ not json' > "$R/supabase/functions/call-push/deno.json"; ( cd "$R" && git add supabase/functions/call-push/deno.json )
                expect "malformed deno.json: refused" 1 "$R"
R=$(mk newfn);  mkdir -p "$R/supabase/functions/brand-new"; echo "export const x = 1;" > "$R/supabase/functions/brand-new/handler.ts"; ( cd "$R" && git add supabase/functions/brand-new/handler.ts )
                expect "new folder with no index.ts and no deno.json: refused" 1 "$R"
R=$(mk prep1563); ( cd "$R" && git ls-files -- 'supabase/functions/*deno.json' | xargs git rm -q --cached )
                expect "no shared map and no function map at all (pre-P1563): nothing to check" 0 "$R"
R=$(mk sharedgone); ( cd "$R" && git rm -q --cached supabase/functions/deno.json )
                expect "shared map deleted from the index, still on disk: refused" 1 "$R"
                expect "unknown argument: exit 2, check not run" 2 "$R" --bogus

# Hook wiring, run for real: the P1886 block of the REAL pre-commit-checks.sh (from its marker to the
# next section header) runs in a repo whose ONLY staged change deletes a function's deno.json. The
# hook's STAGED_FILES leaves deletions out, so the block must not depend on it. _pcc_self points at
# the real scripts/ dir, as the hook resolves it.
HOOK_BLOCK="$TMP/hook-block.sh"
awk '/^# P1886: every edge function folder/{on=1} /^# Strategy-doc integrity/{exit} on{print}' "$ROOT/scripts/pre-commit-checks.sh" > "$HOOK_BLOCK"
if ! grep -q 'check-fn-deno-json.sh' "$HOOK_BLOCK"; then echo "  FAIL  P1886 block not found in pre-commit-checks.sh"; FAILS=$((FAILS+1)); else
  hook() {  # hook <repo> -> prints "errors=N warnings=M"
    ( cd "$1" && RED= GREEN= YELLOW= NC= ERRORS=0 WARNINGS=0 STAGED_FILES="" _pcc_self="$ROOT/scripts/pre-commit-checks.sh" \
        bash -ec ". '$HOOK_BLOCK'; echo errors=\$ERRORS warnings=\$WARNINGS" ) 2>&1 | tail -1
  }
  R=$(mk hookdel); ( cd "$R" && git commit -qm base --no-verify && git rm -q supabase/functions/call-push/deno.json )
  got="$(hook "$R")"; [ "$got" = "errors=1 warnings=0" ] && echo "  PASS  hook: a deletion-only commit is refused ($got)" || { echo "  FAIL  hook on deletion-only commit: $got"; FAILS=$((FAILS+1)); }
  R=$(mk hookok)
  got="$(hook "$R")"; [ "$got" = "errors=0 warnings=0" ] && echo "  PASS  hook: real tree passes ($got)" || { echo "  FAIL  hook on real tree: $got"; FAILS=$((FAILS+1)); }
fi
echo; [ "$FAILS" = 0 ] && echo OK || echo "$FAILS failure(s)"; exit $(( FAILS > 0 ))
