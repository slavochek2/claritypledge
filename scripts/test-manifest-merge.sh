#!/usr/bin/env bash
# Hermetic canary for scripts/lib/manifest-merge.py (P1769).
#
# Builds a real cherry-pick clash on supabase/deploy-manifest.json for each shape and runs
# the resolver against the live index stages, exactly as git-ops.sh ship does. Proves both
# directions: the version-only shape resolves with every version kept, and every other shape
# is left with the file and the clash untouched.
#
# Then it breaks the resolver one check at a time and proves this same canary turns red.
#   MANIFEST_MERGE_RESOLVER   run the scenarios against another resolver (the mutant runs)
#   MANIFEST_MERGE_ONLY       run these scenarios only, and no mutants (set by the mutant runs)
set -uo pipefail

# Inside a pre-commit hook git exports these, and they would aim every command below at
# the outer repository (P785, P1273).
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR GIT_PREFIX
unset MANIFEST_MERGE_TEST_CRASH MANIFEST_MERGE_TEST_CORRUPT
REPO_ROOT="$(git rev-parse --show-toplevel)"
REAL="$REPO_ROOT/scripts/lib/manifest-merge.py"
RESOLVER="${MANIFEST_MERGE_RESOLVER:-$REAL}"
TMP="$(mktemp -d)" || exit 1
[ -n "$TMP" ] && [ -d "$TMP" ] || exit 1
trap 'rm -rf "$TMP"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
M=supabase/deploy-manifest.json

PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  ok   $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  FAIL $1"; }

# write_m OUT PYTHON: the base manifest, changed by a python snippet over `d`, in the shape
# the stamp writes (json.dumps indent=2 and a final newline).
write_m() {
  python3 -I - "$1" "$2" <<'PY'
import json, sys
d = {"prod": {"functions": {"f": "h0"}, "functions_deployed_at": "2026-01-01T00:00:00Z",
              "migrations": ["20260101000000", "20260102000000", "20260102000000"],
              "migrations_deployed_at": "2026-01-02T00:00:00Z"},
     "test": {"functions": {"f": "h0", "g": "g0"}, "functions_deployed_at": "2026-01-01T00:00:00Z",
              "migrations": ["20250101", "20260101000000", "20260102000000", "20260103000000"],
              "migrations_deployed_at": "2026-01-02T00:00:00Z"}}
t, p = d["test"], d["prod"]
def add(*vs, to=None):
    (to or t)["migrations"] = sorted((to or t)["migrations"] + list(vs))
exec(sys.argv[2])
out = d if isinstance(d, str) else json.dumps(d, indent=2) + "\n"
open(sys.argv[1], "w", newline="").write(out)
PY
}

# clash NAME BASE BRANCH MAIN [extra]: repo NAME paused in a clashing cherry-pick.
clash() {
  if [ -n "${MANIFEST_MERGE_ONLY:-}" ] && [[ " $MANIFEST_MERGE_ONLY " != *" $1 "* ]]; then return 1; fi
  rm -rf "${TMP:?}/$1"; mkdir -p "$TMP/$1/supabase"; cd "$TMP/$1" || exit 1
  git init -q; git config user.email canary@example.com; git config user.name canary
  git config commit.gpgsign false; git symbolic-ref HEAD refs/heads/main
  echo seed > seed.txt; git add seed.txt
  if [ "$2" != none ]; then write_m "$M" "$2"; git add "$M"; fi
  git commit -qm base
  git checkout -q -b feature/x; write_m "$M" "$3"; git add "$M"; git commit -qm branch
  git checkout -q main; mkdir -p supabase; write_m "$M" "$4"; git add "$M"; git commit -qm main
  git cherry-pick feature/x >/dev/null 2>&1
  [ "$(git diff --name-only --diff-filter=U)" = "$M" ] || { bad "$1: the fixture did not clash on the manifest"; return 1; }
}
run() { OUT="$(python3 "$RESOLVER" "$M" 2>&1)"; RC=$?; }
state() { git ls-files -s -u -- "$M"; shasum < "$M"; find supabase -type f | sort; }

# refuses NAME REASON: exit 1 with that reason; file, clash and folder exactly as before.
refuses() {
  local before after; before="$(state)"; run; after="$(state)"
  if [ "$RC" = 1 ] && [[ "$OUT" == *"$2"* ]] && [ "$before" = "$after" ]; then ok "$1: stops ($2)"
  else bad "$1: rc=$RC, untouched=$([ "$before" = "$after" ] && echo yes || echo NO), said: $OUT"; fi
  case "$OUT" in *[\<\>\|]*) bad "$1: redirect characters in the message" ;; esac
}
# resolves NAME PYTHON-EXPECTED-TEST-LIST
resolves() {
  local prod_before blob
  prod_before="$(git show ":2:$M" | python3 -I -c 'import sys; s=sys.stdin.read(); print(s[s.index("\"prod\""):s.index("\"test\"")])')"
  run
  if [ "$RC" != 0 ]; then bad "$1: expected to resolve, rc=$RC: $OUT"; return; fi
  blob="$(printf '%s\n' "$OUT" | sed -n 's/^blob //p')"
  [ -z "$(git diff --name-only --diff-filter=U)" ] || bad "$1: still unmerged"
  [ "$blob" = "$(git rev-parse ":$M")" ] || bad "$1: printed blob is not the staged one"
  git diff --quiet -- "$M" || bad "$1: working file differs from the index"
  [ "$(python3 -I -c "import json; print(json.load(open('$M'))['test']['migrations'] == $2)")" = True ] \
    && ok "$1: resolves to the sorted union" || bad "$1: wrong list: $(tr -d ' \n' < "$M")"
  [ "$prod_before" = "$(python3 -I -c "s=open('$M', newline='').read(); print(s[s.index('\"prod\"'):s.index('\"test\"')])")" ] \
    && ok "$1: prod is main's, byte for byte" || bad "$1: prod changed"
  case "$OUT" in *[\<\>\|]*) bad "$1: redirect characters in the message" ;; esac
  [ "$(find supabase -type f)" = "$M" ] || bad "$1: left a stray file"
}
B='["20250101","20260101000000","20260102000000","20260103000000"]'
L='"20250101","20260101000000","20260102000000","20260103000000"'

echo "== the safe shape"
clash end '' 'add("20260201000000")' 'add("20260202000000")' &&
  resolves end "[$L,'20260201000000','20260202000000']"
if [ -z "${MANIFEST_MERGE_ONLY:-}" ]; then
  [ "$(tail -5 "$M" | head -2)" = "$(printf '      "20260202000000"\n    ],')" ] && ok "end: last version has no comma" || bad "end: comma wrong"
  git -c core.editor=true cherry-pick --continue >/dev/null 2>&1 && ok "end: the pick commits" || bad "end: --continue failed"
fi
clash many '' 'add("20260201000000","20260203000000","20260205000000")' 'add("20260202000000","20260204000000")' &&
  resolves many "[$L,'20260201000000','20260202000000','20260203000000','20260204000000','20260205000000']"
clash middle '' 'add("20260102500000")' 'add("20260102600000")' &&
  resolves middle "['20250101','20260101000000','20260102000000','20260102500000','20260102600000','20260103000000']"
clash shared '' 'add("20260201000000","20260202000000")' 'add("20260202000000","20260203000000")' &&
  resolves shared "[$L,'20260201000000','20260202000000','20260203000000']"
clash repeat '' 'add("20260201000000","20260201000000")' 'add("20260202000000")' &&
  resolves repeat "[$L,'20260201000000','20260201000000','20260202000000']"
clash oldrepeat 'add("20260103000000")' 'add("20260103000000","20260201000000")' 'add("20260103000000","20260202000000")' &&
  resolves oldrepeat "[$L,'20260103000000','20260201000000','20260202000000']"
clash mainprod '' 'add("20260201000000")' 'add("20260202000000"); add("20260202000000", to=p); p["functions"]["f"]="h9"' &&
  resolves mainprod "[$L,'20260201000000','20260202000000']"
clash forward '' 'add("20260201000000"); t["migrations_deployed_at"]="2026-02-01T00:00:00Z"' 'add("20260202000000")' &&
  resolves forward "[$L,'20260201000000','20260202000000']"
ODD='import json as j; s=j.dumps(d, indent=2)+"\n"; a=s.index("\"prod\""); z=s.index("\"test\""); d=s[:a]+s[a:z].replace(": ", ":   ").replace("{\n      \"f\"", "{ \n\n   \"f\"")+s[z:]'
clash odd "$ODD" "add('20260201000000'); $ODD" "add('20260202000000'); $ODD" &&
  resolves odd "[$L,'20260201000000','20260202000000']"

echo "== everything else is left alone"
clash ts '' 'add("20260201000000"); t["migrations_deployed_at"]="2026-02-01T00:00:00Z"' 'add("20260202000000"); t["migrations_deployed_at"]="2026-02-02T00:00:00Z"' &&
  refuses ts "something other than 14-digit version lines"
clash prod '' 'add("20260201000000"); p["functions"]["f"]="h1"' 'add("20260202000000")' &&
  refuses prod "the branch changed the prod section"
clash prodformat '' 'add("20260201000000"); import json as j; d=j.dumps(d, indent=2).replace("\"f\": \"h0\"", "\"f\":  \"h0\"", 1)+"\n"' 'add("20260202000000")' &&
  refuses prodformat "the branch changed the prod section"
clash hash '' 't["functions"]["g"]="g1"' 't["functions"]["g"]="g2"' &&
  refuses hash "something other than 14-digit version lines"
clash short '' 'add("20260201")' 'add("20260202")' &&
  refuses short "something other than 14-digit version lines"
clash outside 't["other"]=["20260101000000"]' 't["other"]=["20260101000000","20260201000000"]' 't["other"]=["20260101000000","20260202000000"]' &&
  refuses outside "outside a migrations list"
clash nested 't["functions"]={"migrations":["20260101000000"]}' 't["functions"]={"migrations":["20260101000000","20260201000000"]}' 't["functions"]={"migrations":["20260101000000","20260202000000"]}' &&
  refuses nested "was changed on both sides"
clash gone '' 't["migrations"].remove("20260102000000"); add("20260201000000")' 'add("20260202000000")' &&
  refuses gone "a version was removed from test"
clash gonemain '' 'add("20260201000000")' 't["migrations"].remove("20260101000000"); add("20260202000000")' &&
  refuses gonemain "a version was removed from test"
clash copy 'add("20260101000000")' 'add("20260101000000"); t["migrations"].remove("20260101000000"); add("20260201000000")' 'add("20260101000000"); add("20260202000000")' &&
  refuses copy "a version was removed from test"
clash back 't["migrations_deployed_at"]="2026-01-09T00:00:00Z"' 'add("20260201000000"); t["migrations_deployed_at"]="2026-01-05T00:00:00Z"' 'add("20260202000000"); t["migrations_deployed_at"]="2026-01-09T00:00:00Z"' &&
  refuses back "would move backwards"
# Text order says later, the real instants say earlier: dates are compared as dates.
clash backzone 't["migrations_deployed_at"]="2026-01-09T00:00:00Z"' 'add("20260201000000"); t["migrations_deployed_at"]="2026-01-09T01:00:00+05:00"' 'add("20260202000000"); t["migrations_deployed_at"]="2026-01-09T00:00:00Z"' &&
  refuses backzone "would move backwards"
clash notdate 't["migrations_deployed_at"]="2026-01-09T00:00:00Z"' 'add("20260201000000"); t["migrations_deployed_at"]="soon"' 'add("20260202000000"); t["migrations_deployed_at"]="2026-01-09T00:00:00Z"' &&
  refuses notdate "is not a date"
clash double '' 'add("20260102500000"); t["migrations"].append("20260201000000")' 't["migrations"]=["20260102500000"]+t["migrations"]+["20260202000000"]' &&
  refuses double "would not be the sorted union"
clash unsorted '' 't["migrations"]=["20260109000000"]+t["migrations"]; t["migrations"].append("20260201000000")' 'add("20260202000000")' &&
  refuses unsorted "would not be the sorted union"
clash noanc none 'add("20260201000000")' 'add("20260202000000")' &&
  refuses noanc "no common ancestor"
DUP='import json as j; d=j.dumps(d, indent=2).replace("\"g\": \"g0\"", "\"g\": \"g0\",\n      \"g\": \"g0\"")+"\n"'
clash dup "$DUP" "add('20260201000000'); $DUP" "add('20260202000000'); $DUP" &&
  refuses dup "a key appears twice"
BAD='import json as j; d=j.dumps(d, indent=2)+"x\n"'
clash broken "$BAD" "add('20260201000000'); $BAD" "add('20260202000000'); $BAD" &&
  refuses broken "is not valid JSON"
CRLF='import json as j; d=(j.dumps(d, indent=2)+"\n").replace("\n","\r\n")'
clash nan '' 'add("20260201000000"); t["functions"]["f"]=float("nan")' 'add("20260202000000")' &&
  refuses nan "is not valid JSON"
clash prodcopy '' 'add("20260201000000")' 'add("20260202000000"); p["migrations"].remove("20260102000000")' &&
  refuses prodcopy "a version was removed from prod"
SPACED='import json as j; d=j.dumps(d, indent=2).replace("\"prod\": {", "\"prod\"  : {")+"\n"'
LEAD='import json as j; d=j.dumps(d, indent=2).replace("  \"prod\": {", "   \"prod\": {")+"\n"'
clash prodlead '' "add('20260201000000'); $LEAD" 'add("20260202000000")' &&
  refuses prodlead "prod"
TRAIL='import json as j; d=j.dumps(d, indent=2).replace("\n  },\n  \"test\"", "\n  } ,\n  \"test\"")+"\n"'
clash prodtrail '' "add('20260201000000'); $TRAIL" 'add("20260202000000")' &&
  refuses prodtrail "prod"
clash fraction 't["migrations_deployed_at"]="2026-01-02T00:00:00.1234569Z"' 'add("20260201000000"); t["migrations_deployed_at"]="2026-01-02T00:00:00.1234561Z"' 'add("20260202000000"); t["migrations_deployed_at"]="2026-01-02T00:00:00.1234569Z"' &&
  refuses fraction "is not a date"
clash prodkey '' "add('20260201000000'); $SPACED" 'add("20260202000000")' &&
  refuses prodkey "prod"
clash crlf "$CRLF" "add('20260201000000'); $CRLF" "add('20260202000000'); $CRLF" &&
  refuses crlf "the clash markers could not be read"
clash corrupt '' 'add("20260201000000")' 'add("20260202000000")' &&
  { export MANIFEST_MERGE_TEST_CORRUPT=1; refuses corrupt "would not be the sorted union"; unset MANIFEST_MERGE_TEST_CORRUPT; }

echo "== could not finish"
clash crash '' 'add("20260201000000")' 'add("20260202000000")' && {
  MANIFEST_MERGE_TEST_CRASH=1 python3 "$RESOLVER" "$M" >/dev/null 2>&1
  [ "$(git diff --name-only --diff-filter=U)" = "$M" ] && ok "crash before staging: the clash stays open" || bad "crash: clash closed"
  git -c core.editor=true cherry-pick --continue >/dev/null 2>&1 && bad "crash: --continue landed it" || ok "crash before staging: --continue refuses"
}
clash locked '' 'add("20260201000000")' 'add("20260202000000")' && {
  before="$(state)"; : > .git/index.lock; run; rm -f .git/index.lock; after="$(state)"
  [ "$RC" = 2 ] && [ "$before" = "$after" ] && ok "git add fails: exit 2, file put back, clash open" || bad "locked index: rc=$RC $OUT"
}
clash filter '' 'add("20260201000000")' 'add("20260202000000")' && {
  printf '%s filter=x\n' "$M" > .git/info/attributes; git config filter.x.clean "sed s/20260201000000/20260208000000/"
  before="$(state)"; run; after="$(state)"
  [ "$RC" = 2 ] && [ "$before" = "$after" ] && ok "git stages something else: exit 2, file and clash put back" || bad "filter: rc=$RC untouched=$([ "$before" = "$after" ] && echo yes || echo NO) $OUT"
}
clash stamped '' 'add("20260201000000")' 'add("20260202000000")' && {
  # Another session (a deploy stamp) rewrites and stages the file while the resolver stages it.
  mkdir "$TMP/stampbin"; printf '#!/bin/bash\n[ "$1" = add ] && [ ! -e .git/stamped ] && { : > .git/stamped; echo "{\\"stamp\\": 1}" > %s; %s add %s; }\nexec %s "$@"\n' "$M" "$(command -v git)" "$M" "$(command -v git)" > "$TMP/stampbin/git"; chmod +x "$TMP/stampbin/git"
  OLDPATH="$PATH"; PATH="$TMP/stampbin:$PATH"; run; PATH="$OLDPATH"
  [ "$RC" = 2 ] && [ "$(git show ":0:$M" 2>/dev/null)" = '{"stamp": 1}' ] && [ "$(cat "$M")" = '{"stamp": 1}' ] && ok "another session stages the file: its content is kept, exit 2" || bad "stamped: rc=$RC, kept=[$(cat "$M" | head -c 40)] $OUT"
}
clash badcfg '' 'add("20260201000000")' 'add("20260202000000")' && {
  git config merge.conflictStyle diff3; resolves "diff3 style in config" "[$L,'20260201000000','20260202000000']"; }
if [ -z "${MANIFEST_MERGE_ONLY:-}" ]; then
  cd "$TMP/end" && run; [ "$RC" = 2 ] && ok "no clash: exit 2" || bad "no clash: rc=$RC"
fi

# ---------------------------------------------------------------------------------------
# Mutants: remove one check, and the scenario named for it must turn red. The real resolver
# passes that same scenario in the same mode, or the mutant proves nothing.
if [ -z "${MANIFEST_MERGE_ONLY:-}" ]; then
  echo "== mutants (one check removed each; the named scenario must turn red)"
  python3 -I - "$REAL" "$TMP/mut" <<'PY'
import os, sys
src, out = open(sys.argv[1]).read(), sys.argv[2]
os.makedirs(out)
M = [
 ("ts", "any line allowed in a clash", "if any(m is None for side in parsed for m in side):", "parsed = [[m for m in s if m] for s in parsed]\n        if False:"),
 ("short", "shorter versions allowed", "([0-9]{14})", "([0-9]{8,14})"),
 ("outside", "list position not checked", "if not in_migrations_list(out):", "if False:"),
 ("nested", "two-sided change allowed", 'raise Refuse(f"{where} was changed on both sides")', "return o"),
 ("prodformat", "branch prod not checked", 'if raw_section(texts["the branch"], "prod") != raw_section(texts["base"], "prod"):', "if False:"),
 ("gone", "removal not checked", "if o[v] < b[v] or t[v] < b[v]:", "if False:"),
 ("copy", "removal counted as presence", "if o[v] < b[v] or t[v] < b[v]:", "if not o[v] or not t[v]:"),
 ("gonemain", "main removal not checked", "if o[v] < b[v] or t[v] < b[v]:", "if t[v] < b[v]:"),
 ("gone", "branch removal not checked", "if o[v] < b[v] or t[v] < b[v]:", "if o[v] < b[v]:"),
 ("corrupt", "result list not checked", "if merged != sorted((o | t).elements()):", "if False:"),
 ("double", "doubled version allowed", "if merged != sorted((o | t).elements()):", "if sorted(set(merged)) != sorted(set((o | t).elements())):"),
 ("unsorted", "result sort not checked", "if merged != sorted((o | t).elements()):", "if sorted(merged) != sorted((o | t).elements()):"),
 ("back", "timestamp not checked", "and when(new, k) < when(v, k):", "and False:"),
 ("backzone", "timestamp compared as text", "and when(new, k) < when(v, k):", "and new < v:"),
 ("notdate", "bad date accepted", 'raise Refuse(f"{name} is not a date")', "return datetime.max.replace(tzinfo=__import__('datetime').timezone.utc)"),
 ("noanc", "missing ancestor accepted", "if 1 not in st:", "st.setdefault(1, st[2])\n    if False:"),
 ("dup", "duplicate keys accepted", "if k in seen:", "if False:"),
 ("many", "union takes one side", "(counts[0] | counts[1]).elements()", "counts[0].elements()"),
 ("shared", "union adds copies", "(counts[0] | counts[1]).elements()", "(counts[0] + counts[1]).elements()"),
 ("repeat", "union drops copies", "sorted((counts[0] | counts[1]).elements())", "sorted(counts[0] | counts[1])"),
 ("many", "union not sorted", "sorted((counts[0] | counts[1]).elements())", "sorted((counts[0] | counts[1]).elements(), reverse=True)"),
 ("end", "comma always", 'last_in_list = after.lstrip().startswith("]")', "last_in_list = False"),
 ("middle", "comma never last", 'last_in_list = after.lstrip().startswith("]")', "last_in_list = True"),
 ("badcfg", "marker style not pinned", '"-c", "merge.conflictStyle=merge", ', ""),
 ("odd", "prod rewritten", 'texts["the result"] = result\n', 'result = json.dumps(json.loads(result), indent=2) + "\\n"\n    texts["the result"] = result\n'),
 ("locked", "file not put back", "        f.write(before)\n", "        f.write(data)\n"),
 ("filter", "clash not put back", "        reopen_clash(path, st, before)\n", ""),
 ("filter", "staged content not compared", "if added.returncode != 0 or not blob or staged != blob:", "if added.returncode != 0 or not blob:"),
 ("nan", "bad constant accepted", ", parse_constant=not_json", ""),
 ("stamped", "another session's file put back", "            if f.read() != data:", "            if False:"),
 ("prodtrail", "blanks after prod not compared", "ws.match(text, end).end()]", "end]"),
 ("prodlead", "blanks before prod not compared", "    i = ws.match(text, start).end()\n    while", "    i = start = ws.match(text, start).end()\n    while"),
 ("fraction", "fine fractions compared", "            raise ValueError  # finer than can be compared", "            pass"),
 ("prodkey", "prod key text not compared", "return text[start:ws", "return text[i:ws"),
 ("prodcopy", "prod removal not checked", "        for v in b:\n            if o[v]", "        if s == \"prod\":\n            continue\n        for v in b:\n            if o[v]"),
 ("end", "not staged", 'added = git("add", "--", path)', 'added = git("status")'),
 ("crash", "staged before the file is replaced", '    if os.environ.get("MANIFEST_MERGE_TEST_CRASH") == "1":', '    git("add", "--", path)\n    if os.environ.get("MANIFEST_MERGE_TEST_CRASH") == "1":'),
]
for n, (scenario, name, a, b) in enumerate(M):
    if src.count(a) != 1 and not name.startswith(("union", "shorter")):
        sys.exit(f"mutant anchor not found once: {name}")
    if a not in src:
        sys.exit(f"mutant anchor gone: {name}")
    mutant = src.replace(a, b)
    compile(mutant, name, "exec")
    open(os.path.join(out, f"{n:02d}.{scenario}.{name.replace(' ', '_')}.py"), "w").write(mutant)
PY
  [ $? = 0 ] || bad "the mutants could not be built"
  one() { ( cd "$REPO_ROOT" && MANIFEST_MERGE_RESOLVER="$1" MANIFEST_MERGE_ONLY="$2" bash "$REPO_ROOT/scripts/test-manifest-merge.sh" 2>&1 ); }
  n=0; seen=" "
  for m in "$TMP"/mut/*.py; do
    [ -f "$m" ] || continue
    n=$((n + 1)); b="$(basename "$m" .py)"; sc="$(printf '%s' "$b" | cut -d. -f2)"; name="$(printf '%s' "$b" | cut -d. -f3)"
    if [[ "$seen" != *" $sc "* ]]; then
      seen="$seen$sc "
      c="$(one "$REAL" "$sc")" && grep -q '^  ok ' <<<"$c" || bad "control: the real resolver does not pass '$sc' on its own"
    fi
    o="$(one "$m" "$sc")"
    if grep -q '^  FAIL ' <<<"$o" && ! grep -q 'fixture did not clash' <<<"$o"; then ok "red on $sc: $name"
    else bad "mutant survived on $sc: $name"; fi
  done
  [ "$n" -ge 25 ] || bad "only $n mutants ran"
fi

echo "manifest-merge canary: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ] && [ "$PASS" -gt 0 ]
