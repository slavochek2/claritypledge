#!/usr/bin/env bash
# scripts/test-p1925-android-release.sh: hermetic canary for P1925 (an owed Android release is reported).
#
# Runs the REAL blocks of the /push and /day skill files (extracted, not copied) against temp git
# repositories with a bare "origin" and a fake Google on 127.0.0.1. No network, no Google, no gcloud, no
# keychain, no Gradle. The fixture's app files are this repository's own, read from git, so the rules are
# tested on the real build.gradle and the real link rules.
#
# --mutants   removes each rule the script enforces, one at a time, and requires the suite to fail.
# Exit: 0 all passed · 1 a check failed · 2 a fixture could not be built (not a result).
# Output contract (shell-safety.md): status lines carry no redirect or pipe tokens.
set -u
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR CP_PLAY_API_BASE PLAY_RELEASE_SERVICE_ACCOUNT
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="${P1925_SCRIPT_UNDER_TEST:-$SRC/scripts/lib/android_release.py}"
broken() { echo "FIXTURE: $1"; exit 2; }

if [ "${1:-}" = "--mutants" ]; then
  M="$(mktemp -d)"; trap 'rm -rf "$M"' EXIT
  python3 - "$PY" "$M" <<'E' || broken "a mutation no longer matches the script"
import sys
src=open(sys.argv[1]).read()
muts={
 "R1-rules-file-dropped":('    if path == RULES:\n        return True\n','    if path == RULES:\n        return False\n'),
 "R1-whole-rules-file":('json.dumps([hand_back.get(k) for k in RULE_LISTS])','git("show", f"{commit}:{path}")'),
 "R1-lock-file-counted":('"README.md", "package-lock.json"','"README.md"'),
 "R1-readme-counted":('"README.md", "package-lock.json"','"package-lock.json"'),
 "R1-test-app-counted":('    text = drop_block(text, "apptest")\n',''),
 "R1-version-code-counted":(' and not re.match(r"\\s*versionCode\\s+\\d+\\s*(//.*)?$", x)',''),
 "R1-comments-counted":(' and not x.strip().startswith("//")',''),
 "R2-any-state-is-live":('if s == "PUBLISHED"), default=None)','if s), default=None)'),
 "R3-unreadable-is-ok":('        if why:  # R3\n','        if False:\n'),
 "R3-debt-forgotten":('        live = (read_json(CACHE) or {}).get("live")\n        if live is None:\n            raise Unproven(why)\n','        raise Unproven(why)\n'),
 "R4-unknown-live-version":('        raise Unproven(f"version {live} is live, but {RECORD} does not say which commit it is; add it there if it was uploaded by hand")\n','        live = max(rec)\n'),
 "R5-compared-with-live":('    newest = max(rec)\n','    newest = min(rec)\n'),
 "R5-never-raised":('    if cur > used and not again:\n','    if True:\n'),
 "R6-no-bundle-check":('        if app_id.encode() not in z.read("base/resources.pb"):\n','        if False:\n'),
 "R7-unpushed-commit":('cwd=MAIN, check=False).returncode != 0:  # R7','cwd=MAIN, check=False).returncode == 99:'),
 "R6-no-app-files-check":('            if need not in names:\n','            if False:\n'),
 "R7-older-commit":('    if changed(sha, tip):\n','    if False:\n'),
 "R8-note-never-dropped":('        save_release(pend["versionCode"], pend["commit"])\n    os.unlink(PENDING)','        save_release(pend["versionCode"], pend["commit"])\n        os.unlink(PENDING)'),
 "R2-last-entry-wins":('if code not in out or FURTHEST.index(state) < FURTHEST.index(out[code]):','if True:'),
 "R2-old-version-taken":('if c > live and not changed','if not changed'),
 "R1-block-comment":('        elif text.startswith("/*", i):','        elif False:'),
 "R3-asks-too-often":('    rec = releases_known(None)\n    if live not in rec:  # R4','    rec = releases_known(ask_tracks()[0])\n    if live not in rec:  # R4'),
 "R5-asks-for-nothing":('    if not again and not read_json(PENDING) and cur','    if False and cur'),
 "R8-other-upload-ignored":('    if not lock and not mine:\n','    if False:\n'),
 "R9-extra-package":('    bad += [k for k in have','    [k for k in have'),
 "R8-disk-copy-left-old":('    if untouched:\n','    if False:\n'),
 "R5-raised-code-not-built":('    if version_code(tip) > max(rec):','    if False:'),
 "R8-sent-version-asked-again":('    if code in tracks[PRODUCTION]:\n','    if False:\n'),
 "R8-draft-left-open":('                self.call("DELETE", f"{app}/{edit}")\n','                pass\n'),
 "R8-note-kept-after-a-no":('if e.http and 400 <= e.http < 500:','if False:'),
 "R8-note-dropped-when-unclear":('if e.http and 400 <= e.http < 500:','if True:'),
 "R9-packages-unchecked":('    if bad:\n        raise Refused(f"the installed','    if False:\n        raise Refused(f"the installed'),
 "R5-open-edits-overwritten":('    if git("status", "--porcelain", "--", GRADLE).strip():\n','    if False:\n'),
 "R5-google-codes-ignored":('used = max({newest} | held(tracks))','used = newest'),
 "changes-lists-website-edits":('        if changed(f"{sha}^", sha):','        if True:'),
 "review-cancelled":('?changesInReviewBehavior=ERROR_IF_IN_REVIEW',''),
}
for part in "ab": open(f"{sys.argv[2]}/control-{part}.py","w").write(src)  # untouched: must pass, or "caught" means nothing
for n,(a,b) in muts.items():
    if src.count(a)!=1: print("no single match:",n); sys.exit(1)
    open(f"{sys.argv[2]}/{n}.py","w").write(src.replace(a,b))
E
  for f in "$M"/*.py; do
    case "$(basename "$f")" in control-a.py|R[1-4]-*|changes-*|R8-sent*|R8-draft*) part=a ;; *) part=b ;; esac
    ( P1925_PART="$part" P1925_STOP_AT_FIRST=1 P1925_SCRIPT_UNDER_TEST="$f" bash "${BASH_SOURCE[0]}" > "$f.log" 2>&1; echo $? > "$f.rc" ) &
    while [ "$(jobs -rp | wc -l)" -ge 8 ]; do sleep 0.2; done
  done
  wait
  alive=0; n=0
  for f in "$M"/*.py; do
    name="$(basename "$f" .py)"
    case "$name" in control-*) [ "$(cat "$f.rc")" = 0 ] && echo "  OK   the untouched script passes ($name)" || { echo "  FAIL the untouched script does not pass ($name): the results below prove nothing"; alive=1000; }; continue ;; esac
    n=$((n+1))
    if [ "$(cat "$f.rc")" = 1 ]; then echo "  OK   caught: $name, by:$(grep '^  FAIL' "$f.log" | head -1 | cut -c7-110)"
    else echo "  FAIL not caught: $name (exit $(cat "$f.rc"))"; alive=$((alive+1)); fi
  done
  if [ "$alive" -ge 1000 ]; then echo "mutants: no result"; else echo "mutants: $((n-alive)) of $n caught"; fi; [ "$alive" = 0 ]; exit
fi

PASS=0; FAIL=0
ok()  { echo "  OK   $1"; PASS=$((PASS+1)); }
bad() { echo "  FAIL $1"; FAIL=$((FAIL+1)); [ -z "${P1925_STOP_AT_FIRST:-}" ] || exit 1; }
is()    { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (wanted '$2', got '$3')"; fi; }
has()   { case "$2" in *"$3"*) ok "$1" ;; *) bad "$1 (no '$3' in: $(printf '%s' "$2" | tr '\n<>|' ' ' | cut -c1-300))" ;; esac; }
hasnt() { case "$2" in *"$3"*) bad "$1 (found '$3')" ;; *) ok "$1" ;; esac; }

T="$(mktemp -d)"; trap 'kill $SRV 2>/dev/null; wait $SRV 2>/dev/null; rm -rf "$T"' EXIT
export PYTHONDONTWRITEBYTECODE=1 GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.email t@t.t; git config --global user.name t; git config --global init.defaultBranch main
git config --global commit.gpgsign false; git config --global core.hooksPath /dev/null

# --- the real skill blocks --------------------------------------------------------------------------
python3 - "$SRC" "$T" <<'E' || broken "the skill blocks were not found"
import re,sys
src,t=sys.argv[1:]
push=open(f"{src}/.claude/commands/slava/build/push.md").read()
def block(head):
    sec=push.split(head,1)[1]; return re.search(r"```bash\n(.*?)```",sec,re.S).group(1)
open(f"{t}/push-prepare.sh","w").write(block("### 2.05. Android"))
open(f"{t}/push-check.sh","w").write(block("### 7.5. Android"))
day=open(f"{src}/.claude/commands/slava/maintain/day-cp.md").read()
a=day.index('echo "=== ANDROID APP RELEASE (P1925) ==="'); b=day.index('echo "=== ',a+10)
root=re.search(r'^TESTDB_ROOT=.*$',day,re.M).group(0)
open(f"{t}/day.sh","w").write(root+"\n"+day[a:b])
E

# --- fake Google --------------------------------------------------------------------------------------
cat > "$T/google.py" <<'E'
import http.server,json,re,sys
T=sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def log_message(s,*a): pass
    def out(s,code,d):
        b=json.dumps(d).encode(); s.send_response(code); s.send_header("Content-Length",str(len(b))); s.end_headers(); s.wfile.write(b)
    def go(s):
        n=int(s.headers.get("Content-Length") or 0); body=s.rfile.read(n)
        g=json.load(open(T+"/google.json"))
        open(T+"/calls","a").write(f"{s.command} {s.path}\n")
        if g.get("down"): return s.out(503,{"error":{"message":"down"}})
        m=re.search(r"/tracks/(\w+)/releases$",s.path)
        e=re.search(r"/edits/e1/tracks/(\w+)$",s.path)
        if e and s.command=="GET": return s.out(200,{"track":e.group(1),"releases":[{"versionCodes":[c],"status":"completed"} for c in g.get(e.group(1),{})]})
        if s.command=="DELETE": return s.out(200,{})
        if m and m.group(1) in g.get("quota",[]): return s.out(403,{"error":{"message":"Listing releases quota exceeded."}})
        if m: return s.out(200,{"releases":[{"releaseLifecycleState":"RELEASE_LIFECYCLE_STATE_"+st,"activeArtifacts":[{"versionCode":int(c)}]} for c,sts in g.get(m.group(1),{}).items() for st in sts.split()]})
        if s.path.endswith("/edits"): return s.out(200,{"id":"e1"})
        if "/bundles" in s.path: return s.out(200,{"versionCode":g["uploads_as"]})
        if s.command=="PUT": open(T+"/put","wb").write(body); return s.out(200,{})
        if ":commit" in s.path:
            if g.get("refuse"): return s.out(g["refuse"],{"error":{"message":"a release is in review"}})
            g.setdefault("internal",{})[str(g["uploads_as"])]="PUBLISHED"; json.dump(g,open(T+"/google.json","w")); return s.out(200,{})
        s.out(404,{"error":{"message":"no such path"}})
    do_GET=do_POST=do_PUT=do_DELETE=go
srv=http.server.HTTPServer(("127.0.0.1",0),H); open(T+"/port","w").write(str(srv.server_port)); srv.serve_forever()
E
echo '{}' > "$T/google.json"; python3 "$T/google.py" "$T" & SRV=$!
for _ in $(seq 50); do [ -s "$T/port" ] && break; sleep 0.1; done; [ -s "$T/port" ] || broken "the fake Google did not start"
export CP_PLAY_API_BASE="http://127.0.0.1:$(cat "$T/port")"
google() { printf '%s' "$1" > "$T/google.json"; }

# --- fixture: version 2 live and recorded, main equal to it ----------------------------------------------
G=android/app/android/app/build.gradle; JAVA=android/app/android/app/src/main/java/com/claritypledge/app/MainActivity.java
RULES=src/lib/app-link-rules.json; REC=android/play-releases.json
R="$T/repo"
git init -q --bare "$T/origin.git"; git init -q "$R"; cd "$R" || broken "no repository"
( cd "$SRC" && git archive HEAD android/app "$RULES" ) | tar x -C "$R" || broken "the app files could not be read"
mkdir -p scripts/lib .private/android src/app
sed -i.bak -E 's/^( *versionCode )[0-9]+$/\12/' "$G" && rm "$G.bak"
cp "$PY" scripts/lib/android_release.py; cp "$SRC/scripts/android-release.sh" scripts/; chmod +x scripts/android-release.sh
cat > scripts/git-ops.sh <<'E'
#!/usr/bin/env bash
# fake commit-to-main: the argument shape the real one takes
[ "$1" = commit-to-main ] || exit 9; shift
while [ $# -gt 0 ]; do case "$1" in --message) m="$2" ;; --files) f="$2" ;; --content-file) c="$2" ;; --expect-head-blob) b="$2" ;; *) exit 9 ;; esac; shift 2; done
[ -e "$(git rev-parse --git-common-dir)/refuse-commit" ] && { echo "refused"; exit 1; }
[ "$(git rev-parse -q --verify "HEAD:$f" || echo none)" = "$b" ] || exit 4
git update-index --add --cacheinfo "100644,$(git hash-object -w "$c"),$f" && git commit -q -m "$m"
E
chmod +x scripts/git-ops.sh
echo '{"client":[{"client_info":{"mobilesdk_app_id":"1:42:android:prod","android_client_info":{"package_name":"com.claritypledge.app"}}}]}' > .private/android/google-services.json
echo .private > .gitignore; echo site > src/app/page.tsx
git add .gitignore android scripts src && git commit -q -m base || broken "no base commit"
B2=$(git rev-parse HEAD)
echo "{\"releases\": [{\"versionCode\": 2, \"commit\": \"$B2\"}]}" > "$REC"; git add "$REC"; git commit -q -m record
git remote add origin "$T/origin.git"; git push -q origin main || broken "no origin"
BASE=$(git rev-parse HEAD); COMMON=$(git rev-parse --path-format=absolute --git-common-dir)
LIVE2='{"production":{"2":"PUBLISHED"}}'

reset() { git reset -q --hard "$BASE"; git push -qf origin main; rm -f "$COMMON"/cp-android-* "$COMMON/refuse-commit" "$T/calls" "$T/put"; google "$LIVE2"; }
land()  { git add -- "$@"; git commit -q -m "change ${1##*/}"; git push -q origin main; }
push_says() { bash "$T/push-check.sh" 2>&1; }
day_says()  { DAY_CHECK_FILE=/dev/null bash "$T/day.sh" 2>&1; }
owed()   { local p d; p="$(push_says)"; d="$(day_says)"; has "$1: /push says owed" "$p" "Android release owed"; has "$1: /push gets exit 1" "$p" "rc=1"
           has "$1: /day says owed" "$d" "CHECK cp.android problem Android release owed"; [ -z "${2:-}" ] || { has "$1: says where it stands" "$d" "$2"; has "$1: state for /push" "$p" "state=$3"; }; }
quiet()  { local p d; p="$(push_says)"; d="$(day_says)"; has "$1: /push gets exit 0" "$p" "rc=0"; hasnt "$1: /push is silent" "$p" "owed"; has "$1: /day says ok" "$d" "CHECK cp.android ok"; }
unproven() { local p d; p="$(push_says)"; d="$(day_says)"; has "$1: /push gets exit 2" "$p" "rc=2"; has "$1: /day says unproven" "$d" "CHECK cp.android unproven"; [ -z "${2:-}" ] || has "$1: says why" "$d" "$2"; }
put() { python3 - "$@" <<'E'
import sys
f,a,b=sys.argv[1:]; s=open(f).read(); assert s.count(a)>=1,(f,a); open(f,"w").write(s.replace(a,b,1))
E
}

# P1925_PART (used by --mutants): "a" = sections 1 and 2, "b" = the rest; unset = everything.
if [ "${P1925_PART:-a}" = a ]; then
echo "1. what counts as an app change"
reset; quiet "nothing changed"
is "one question to Google per check when nothing is owed" 2 "$(grep -c "" "$T/calls")"
echo "// new" >> src/app/page.tsx; land src/app/page.tsx; quiet "website-only change"
echo x >> android/app/README.md; land android/app/README.md; quiet "README"
put android/app/package-lock.json '"lockfileVersion"' '"_x": 1, "lockfileVersion"'; land android/app/package-lock.json; quiet "lock file"
put "$RULES" '"_about": "' '"_about": "new words. '; land "$RULES"; quiet "comment in the link rules"
python3 - "$RULES" <<'E'
import json,sys
d=json.load(open(sys.argv[1])); d["somethingForTheWebsite"]=["/x"]; json.dump(d,open(sys.argv[1],"w"),indent=2)
E
land "$RULES"; quiet "website part of the link rules"
put "$G" 'app-test.claritypledge.com' 'app-test2.claritypledge.com'; land "$G"; quiet "test app only"
put "$G" '        // Play refuses' '        // Google Play refuses'; put "$G" 'versionCode 2' 'versionCode 3'; land "$G"; quiet "version code and its comment"
reset; echo "// code" >> "$JAVA"; land "$JAVA"; owed "app code" "no version with it has been built" "not-built"
reset; python3 - "$RULES" <<'E'
import json,sys
d=json.load(open(sys.argv[1])); d["handBack"]["paths"].append("/new-return"); json.dump(d,open(sys.argv[1],"w"),indent=2)
E
land "$RULES"; owed "a link rule the app is built with"
reset; put "$G" 'firebase-bom:' 'firebase-bom:9'; land "$G"; owed "a library in build.gradle"

reset; put "$G" 'apptest {' 'apptest { /* { */'; land "$G"; quiet "a block comment inside the test app's part"
printf '\nandroid.signingConfigs {\n    apptest { x = 1 }\n}\n' >> "$G"; land "$G"
put "$G" 'apptest { x = 1 }' 'apptest { x = 2 }'; git add "$G"; git commit -q -m second; is "a second part for the test app" "[]" "$(python3 -c 'import sys; sys.path.insert(0,"scripts/lib"); import android_release as a; print(a.changed("HEAD^","HEAD"))')"
is "a comment behind the version code" "7 [] versionCode 8 // note" "$(python3 - <<'PY'
import sys,re; sys.path.insert(0,"scripts/lib"); import android_release as a
g=a.git; body="  versionCode 7 // note\n"
a.git=lambda *x: body if x[0]=="show" else g(*x)
src=open("scripts/lib/android_release.py").read(); pat=re.search(r're\.sub\(r"(\^\(\[ .*?)", rf',src).group(1)
print(a.version_code("HEAD"), [l for l in a.normal_gradle(body).split("\n") if l.strip()], re.sub(pat, r"\g<1>8", body, flags=re.M).strip())
PY
)"
has "outside a checkout it is unproven" "$(cd "$T" && "$R/scripts/android-release.sh" --check; echo "rc=$?")" "rc=2"
reset; put "$G" 'apptest {' 'apptest { /* { */'; put "$G" 'firebase-bom:' 'firebase-bom:9'; land "$G"; owed "a library after that comment"

echo "2. owed until Google has published it"
reset; echo "// code" >> "$JAVA"; put "$G" 'versionCode 2' 'versionCode 3'; land "$G" "$JAVA"; B3=$(git rev-parse HEAD)
python3 - "$REC" "$B3" <<'E'
import json,sys
d=json.load(open(sys.argv[1])); d["releases"].append({"versionCode":3,"commit":sys.argv[2]}); json.dump(d,open(sys.argv[1],"w"))
E
land "$REC"
google '{"production":{"2":"PUBLISHED"},"internal":{"3":"PUBLISHED"}}'; owed "in internal testing" "waits for your yes" waiting
google '{"production":{"2":"PUBLISHED","3":"IN_REVIEW"},"internal":{"3":"PUBLISHED"}}'; owed "in review" "in review at Google" in-review
google '{"production":{"2":"PUBLISHED","3":"QUEUED"}}'; owed "queued for review" "in review at Google" in-review
google '{"production":{"2":"PUBLISHED","3":"APPROVED_NOT_PUBLISHED"}}'; owed "approved, not published" "waits to be published" approved
google '{"production":{"2":"PUBLISHED","3":"NOT_APPROVED"}}'; owed "refused" "Google refused version 3" refused
google '{"production":{"2":"PUBLISHED","3":"NOT_APPROVED IN_REVIEW DRAFT"}}'; owed "refused, then sent again" "in review at Google" in-review
google '{"production":{"2":"PUBLISHED"},"internal":{"3":"PUBLISHED"},"quota":["production"]}'; owed "no more state reads, not sent yet" "waits for your yes" waiting
google '{"production":{"2":"PUBLISHED","3":"IN_REVIEW"},"internal":{"3":"PUBLISHED"},"quota":["production"]}'; owed "no more state reads, sent already" "was sent to production" unknown
: > "$T/calls"; google '{"production":{"2":"PUBLISHED"},"internal":{"3":"PUBLISHED"}}'; push_says > /dev/null
: > "$T/calls"; google '{"production":{"2":"PUBLISHED","3":"IN_REVIEW"},"internal":{"3":"PUBLISHED"}}'; has "in review" "$(push_says)" "state=in-review"; is "no draft when the review state answers it" 0 "$(grep -c "^POST" "$T/calls")"
: > "$T/calls"; google '{"production":{"2":"PUBLISHED"},"internal":{"3":"PUBLISHED"}}'; push_says > /dev/null
is "every draft is thrown away" "$(grep -c "^POST .*/edits$" "$T/calls")" "$(grep -c "^DELETE" "$T/calls")"
google '{"production":{"2":"PUBLISHED","3":"DRAFT"}}'; owed "a draft nobody sent" "not sent to Google" prepared
google '{"down":true}'; owed "Google unreadable after an upload" "Google not fully readable now" unknown
google '{"production":{"3":"PUBLISHED"},"internal":{"3":"PUBLISHED"}}'; quiet "published"
google '{"down":true}'; unproven "Google unreadable, nothing changed since" "last one seen live"
google '{"production":{"3":"PUBLISHED"}}'; git show "$BASE:$JAVA" > "$JAVA"; land "$JAVA"; owed "code taken back to an older version" "no version with it has been built" "not-built"
git show "$B3:$JAVA" > "$JAVA"; land "$JAVA"; google '{"down":true}'
echo "// more" >> "$JAVA"; land "$JAVA"; owed "Google unreadable, app code changed since" "no version with it" unknown
rm -f "$COMMON"/cp-android-live.json; unproven "Google never answered"
google '{"production":{"9":"PUBLISHED"}}'; unproven "a live version nobody recorded" "version 9 is live"
google '{"production":{"3":"PUBLISHED"}}'; echo "// again" >> "$JAVA"; land "$JAVA"; bash "$T/push-check.sh" > /dev/null
echo "// site words" >> src/app/page.tsx; put "$RULES" '"_about": "' '"_about": "site-only edit. '; land src/app/page.tsx "$RULES"
python3 - "$RULES" <<'E'
import json,sys
d=json.load(open(sys.argv[1])); d["handBack"]["paths"].append("/zz"); json.dump(d,open(sys.argv[1],"w"),indent=2)
E
land "$RULES"
OUT="$(./scripts/android-release.sh --changes)"; has "the change list has the rule change" "$OUT" "change app-link-rules.json"; hasnt "and not the website edit of the same file" "$OUT" "change page.tsx"; has "the change list names the commits" "$OUT" "change MainActivity.java"; hasnt "and leaves out released ones" "$OUT" "change build.gradle"
git remote set-url origin "$T/nowhere"; unproven "the live main unreadable" "live main could not be read"; git remote set-url origin "$T/origin.git"

fi
if [ "${P1925_PART:-b}" = b ]; then
echo "3. the version code travels in the push"
reset; OUT="$(bash "$T/push-prepare.sh")"; has "no app change: nothing raised" "$OUT" "nothing to raise"; is "Google is not asked" "" "$(cat "$T/calls" 2>/dev/null)"; is "no commit" "$BASE" "$(git rev-parse HEAD)"
echo "// code" >> "$JAVA"; git commit -qam "app change"; OUT="$(bash "$T/push-prepare.sh")"; has "app change: raised" "$OUT" "raised the version code to 3"
has "the commit holds it" "$(git show "HEAD:$G")" "versionCode 3"; is "and nothing else" "$G" "$(git show --name-only --format= HEAD)"; is "the tree is clean" "" "$(git status --porcelain)"
K=$(git rev-parse HEAD); echo "// open" >> "$G"; echo "// c" >> "$JAVA"; git add "$JAVA"; git commit -q -m two; google '{"production":{"2":"PUBLISHED"},"internal":{"3":"PUBLISHED"}}'
OUT="$(bash "$T/push-prepare.sh")"; has "open edits in build.gradle are left alone" "$OUT" "has uncommitted edits"; git show "HEAD:$G" > "$G"
OUT="$(bash "$T/push-prepare.sh")"; has "a code Google holds and we never recorded counts as used" "$OUT" "raised the version code to 4"; git reset -q --hard "$K"; google "$LIVE2"
H=$(git rev-parse HEAD); bash "$T/push-prepare.sh" > /dev/null; is "a second push raises nothing" "$H" "$(git rev-parse HEAD)"
git push -q origin main; UP="$H"

echo "4. upload"
mkbundle() { python3 - "$T/b.aab" "$1" "${2:-0}" <<'E'
import sys,zipfile
z=zipfile.ZipFile(sys.argv[1],"w")
for n in ("capacitor.config.json","capacitor.plugins.json","native-bridge.js","public/index.html")[int(sys.argv[3]):]: z.writestr("base/assets/"+n,"x")
z.writestr("base/resources.pb",sys.argv[2])
E
}
export CP_ANDROID_TEST_BUNDLE="$T/b.aab"
up() { ./scripts/android-release.sh --upload --sha "$1" 2>&1; echo "rc=$?"; }
google '{"production":{"2":"PUBLISHED"},"uploads_as":3}'
mkbundle "no firebase here"; OUT="$(up "$UP")"; has "a bundle that could not ring is refused" "$OUT" "could not ring"; hasnt "nothing reached Google" "$(cat "$T/calls")" "/bundles"
note() { if [ -e "$COMMON/cp-android-pending.json" ]; then echo kept; else echo gone; fi; }
mkbundle "id 1:42:android:prod" 1; has "a bundle without the app files is refused" "$(up "$UP")" "the bundle lacks"
mkbundle "id 1:42:android:prod"
google '{"production":{"2":"PUBLISHED"},"uploads_as":3,"refuse":400}'; OUT="$(up "$UP")"; has "Google refuses: nothing released" "$OUT" "nothing was released"; is "and no upload note stays" gone "$(note)"
google '{"production":{"2":"PUBLISHED"},"uploads_as":3,"refuse":503}'; up "$UP" > /dev/null; is "an unclear answer keeps the note" kept "$(note)"
google '{"down":true}'; bash "$T/push-prepare.sh" > /dev/null; is "Google unreadable keeps the note" kept "$(note)"
google "$LIVE2"; bash "$T/push-prepare.sh" > /dev/null; is "Google does not hold it: the note is dropped" gone "$(note)"
google '{"production":{"2":"PUBLISHED"},"uploads_as":3}'
echo "// local" >> "$JAVA"; git commit -qam "not pushed"; OUT="$(up "$(git rev-parse HEAD)")"; has "an unpushed commit is refused" "$OUT" "not on origin/main"; git reset -q --hard "$UP"
OUT="$(up "$BASE")"; has "an older commit is refused when main has newer app code" "$OUT" "newer app code"
google '{"production":{"2":"PUBLISHED"},"uploads_as":4}'; OUT="$(up "$UP")"; has "a bundle of another version is refused" "$OUT" "nothing was released"
google '{"production":{"2":"PUBLISHED"},"uploads_as":3}'; : > "$T/calls"; touch "$COMMON/refuse-commit"
OUT="$(up "$UP")"; has "the record commit fails after the upload" "$OUT" "the record is not committed yet"; has "which is still an upload" "$OUT" "rc=0"; has "/push still knows the build" "$(push_says)" "state=waiting"
has "only internal testing is written" "$(cat "$T/put")" '"track": "internal"'; hasnt "production is never written" "$(grep -v '^GET' "$T/calls")" "production"
has "a review in progress is never cancelled" "$(cat "$T/calls")" "changesInReviewBehavior=ERROR_IF_IN_REVIEW"
python3 -c "import fcntl,sys,time; f=open(sys.argv[1],'w'); fcntl.flock(f,fcntl.LOCK_EX); print('held',flush=True); time.sleep(20)" "$COMMON/cp-android-upload.lock" > "$T/held" & HOLD=$!
for _ in $(seq 50); do [ -s "$T/held" ] && break; sleep 0.1; done
has "a check beside a running upload opens no draft" "$(: > "$T/calls"; push_says; grep -c "^POST" "$T/calls")" "another session is uploading"; is "none at all" 0 "$(grep -c "^POST" "$T/calls")"
rm "$COMMON/refuse-commit"; bash "$T/push-prepare.sh" > /dev/null; is "another session's upload note is left alone" kept "$(note)"; kill "$HOLD"; wait "$HOLD" 2>/dev/null
bash "$T/push-prepare.sh" > /dev/null; has "the next push finishes the record" "$(git show "HEAD:$REC")" "$UP"
is "and leaves nothing behind to commit" "" "$(git status --porcelain)"
is "and raises nothing" "3" "$(sed -nE 's/^ *versionCode ([0-9]+)$/\1/p' "$G")"
git push -q origin main; owed "after not now, the next push" "waits for your yes" waiting; has "without a new build" "$(up "$UP")" "already used"
OUT="$(./scripts/android-release.sh --prepare --again)"; has "after a refusal a fresh code can be raised" "$OUT" "raised the version code to 4"
land "$G"; google '{"production":{"2":"PUBLISHED","3":"NOT_APPROVED"},"internal":{"3":"PUBLISHED"}}'; owed "and that one is built next" "no version with it has been built" "not-built"
OUT="$(./scripts/android-release.sh --release 2>&1)"; has "there is no production command" "$OUT" "usage"

echo "5. the build packages"
pk() { python3 - "$R/scripts/lib" "$1" <<'E'
import json,os,sys
sys.path.insert(0,sys.argv[1]); import android_release as a
want=json.loads(a.git("show","HEAD:android/app/package-lock.json"))["packages"]; want["node_modules/opt"]={"optional":True,"integrity":"sha512-o"}
a.git=lambda *x: json.dumps({"packages":want}); have=dict(want); k=[x for x in want if x][0]
if sys.argv[2]=="changed": have[k]={**have[k],"integrity":"sha512-other"}
if sys.argv[2]=="missing": del have[k]
o=["node_modules/opt"]
if sys.argv[2]=="optional": have[o[0]]={**have[o[0]],"integrity":"sha512-other"}
if sys.argv[2]=="no-optional": [have.pop(x) for x in o]
if sys.argv[2]=="extra": have["node_modules/stray"]={"integrity":"sha512-x"}
d=a.MAIN+"/android/app/node_modules"; os.makedirs(d,exist_ok=True); json.dump({"packages":have},open(d+"/.package-lock.json","w"))
try: a.packages_match("HEAD"); print("match")
except a.Refused as e: print("refused",e)
E
}
is "the locked packages pass" "match" "$(pk same)"; has "a changed one is refused" "$(pk changed)" "do not match"; has "a missing one is refused" "$(pk missing)" "do not match"; has "a changed optional one is refused" "$(pk optional)" "do not match"; is "an absent optional one is fine" "match" "$(pk no-optional)"
has "an extra one is refused" "$(pk extra)" "do not match"

echo "6. the real record"
if git -C "$SRC" cat-file -e 0fe92d5ef 2>/dev/null; then
  python3 - "$SRC" <<'E' && ok "each recorded commit holds its version code" || bad "each recorded commit holds its version code"
import json,re,subprocess,sys
for r in json.load(open(sys.argv[1]+"/android/play-releases.json"))["releases"]:
    t=subprocess.run(["git","-C",sys.argv[1],"show",r["commit"]+":android/app/android/app/build.gradle"],capture_output=True,text=True,check=True).stdout
    assert re.search(r"^\s*versionCode %d$"%r["versionCode"],t,re.M),r
E
else echo "  SKIP the recorded commits are not in this clone"; fi
is "git records the script as executable" "100755" "$(git -C "$SRC" ls-files -s -- scripts/android-release.sh | cut -d' ' -f1)"

fi

echo "p1925: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
