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
 "R10-name-counted":("            and not re.match(r'\\s*versionName\\s+\"[^\"]*\"\\s*(//.*)?$', x)]\n","            ]\n"),
 "R10-name-not-raised":('rf\'\\g<1>"{name_for(code)}"\'','rf\'\\g<1>"1.0"\''),
 "R10-hand-raised-left":('        if cur > used and version_name("HEAD")','        if False and version_name("HEAD")'),
 "R10-wrong-name-uploaded":('    if version_name(sha) != name_for(code):  # R10\n','    if False:\n'),
 "R11-raised-early":('    if live < waiting:\n','    if False:\n'),
 "R11-percentage-is-enough":('    if tracks[PRODUCTION].get(live) != "completed":','    if False:'),
 "R11-rollout-still-with-google":('    if live in google.pending:','    if False:'),
 "R11-reads-in-the-wrong-order":('(tracks, why), states = ask_tracks(), google.states()','states, (tracks, why) = google.states(), ask_tracks()'),
 "R11-behind-reads-as-lifted":('        low, waiting = tip_low, tip_waiting\n','        pass\n'),
 "R11-off-from-an-old-checkout":('cwd=MAIN, check=False).returncode != 0:\n        raise Refused("this checkout','cwd=MAIN, check=False).returncode == 99:\n        raise Refused("this checkout'),
 "R11-none-published-quiet":('            seen["live"] = 0  #','            pass  #'),
 "R11-unreadable-reads-as-stuck":('        if "UNSPECIFIED" not in states.values():\n','        if True:\n'),
 "R11-saved-change-ignored":('                if state != "PUBLISHED":\n','                if state in IN_REVIEW + ("APPROVED_NOT_PUBLISHED",):\n'),
 "R11-retry-ignores-a-lift":('    elif head_blob(MINIMUM) != blob:\n','    elif False:\n'),
 "R11-garbled-answer-keeps-the-raise":('        except (AttributeError, KeyError, TypeError, ValueError):\n            raise Unproven("Google\'s answer','        except ZeroDivisionError:\n            raise Unproven("Google\'s answer'),
 "R11-live-name-unchecked":('    if below(version_name(rec[live]), name):\n','    if False:\n'),
 "R11-unrecorded-live":('    if live not in rec:\n        raise Unproven(f"version {live} is live, but {RECORD} does not say which commit it is")\n','    if live not in rec:\n        rec[live] = "HEAD"\n'),
 "R11-wait-kept-after-raise":('else name, None, f"feat','else name, waiting, f"feat'),
 "R11-blocks-the-version-code":('        failed = e if isinstance(e, Refused) else None\n','        raise\n'),
 "R11-old-names-forced":('    if version_name(rec[code]) != name_for(code):\n','    if False:\n'),
 "R11-never-uploaded-forced":('    if code not in rec:\n        raise Refused(f"version {code} was never','    if False:\n        raise Refused(f"version {code} was never'),
 "R11-minimum-lowered":('    if not below(low, name_for(code)):\n','    if False:\n'),
 "R11-older-replaces-newer":('    if waiting is not None and waiting >= code:\n','    if False:\n'),
 "R11-unpushed-raise-kept":('save_minimum(tip_low if below(tip_low, low) else low, None','save_minimum(low, None'),
 "R11-wait-not-shown":('    if waiting is not None and below(tip_low, name_for(waiting)):\n','    if False:\n'),
 "R11-unpushed-raise-not-shown":('    if below(tip_low, low):\n        return int(low','    if False:\n        return int(low'),
 "R11-wait-lost-when-unproven":('    if failed and not waits and not stuck:\n','    if failed:\n'),
 "R11-stuck-not-shown":('        stuck = below(','        stuck = False and below('),
 "R11-stuck-from-an-old-answer":('        live = (read_json(CACHE) or {}).get("live")\n        if live is None:\n            raise Unproven(why)','        live = seen["live"] = (read_json(CACHE) or {}).get("live")\n        if live is None:\n            raise Unproven(why)'),
 "R11-stuck-unrecorded":('in rec else name_for(seen["live"]), low)','in rec else low, low)'),
 "R11-unpushed-raise-unchecked":('    raised = below(tip_low, low)\n','    raised = False\n'),
 "R11-unpushed-raise-stays":('        if raised:\n            save_minimum(tip_low, target','        if False:\n            save_minimum(tip_low, target'),
 "R11-late-raise-overwrites-off":('or newer", blob)','or newer", None)'),
 "R11-unpushed-raise-stays-offline":('        tip = "refs/remotes/origin/main"  #','        raise  #'),
 "R11-lift-not-shown":('    if below(low, tip_low):\n','    if False:\n'),
 "R11-hanging-origin":('    except subprocess.TimeoutExpired:\n        raise Unproven("the live main','    except ZeroDivisionError:\n        raise Unproven("the live main'),
 "R10-newer-code-overwritten":('    if version_code("HEAD") > code:\n','    if False:\n'),
 "R11-open-edits-overwritten":('    if git("status", "--porcelain", "--", MINIMUM).strip():\n','    if False:\n'),
 "review-cancelled":('?changesInReviewBehavior=ERROR_IF_IN_REVIEW',''),
}
for part in "abc": open(f"{sys.argv[2]}/control-{part}.py","w").write(src)  # untouched: must pass, or "caught" means nothing
for n,(a,b) in muts.items():
    if src.count(a)!=1: print("no single match:",n); sys.exit(1)
    open(f"{sys.argv[2]}/{n}.py","w").write(src.replace(a,b))
E
  for f in "$M"/*.py; do
    case "$(basename "$f")" in control-a.py|R[1-4]-*|changes-*|R8-sent*|R8-draft*) part=a ;; control-c.py|R1[01]-*) part=c ;; *) part=b ;; esac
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
import http.server,json,re,subprocess,sys
T=sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def log_message(s,*a): pass
    def out(s,code,d):
        b=json.dumps(d).encode(); s.send_response(code); s.send_header("Content-Length",str(len(b))); s.end_headers(); s.wfile.write(b)
    def go(s):
        n=int(s.headers.get("Content-Length") or 0); body=s.rfile.read(n)
        g=json.load(open(T+"/google.json"))
        open(T+"/calls","a").write(f"{s.command} {s.path}\n")
        if g.get("meanwhile"): # another session does this while the script waits for Google, once
            do=g.pop("meanwhile"); json.dump(g,open(T+"/google.json","w")); subprocess.run(do,shell=True,cwd=T+"/repo",check=True)
        if g.get("down"): return s.out(503,{"error":{"message":"down"}})
        m=re.search(r"/tracks/(\w+)/releases$",s.path)
        e=re.search(r"/edits/e1/tracks/(\w+)$",s.path)
        if e and s.command=="GET": return s.out(200,{"track":e.group(1),"releases":[{"versionCodes":[c],"status":"inProgress" if c in g.get("partial",[]) else "completed"} for c in g.get(e.group(1),{})]})
        if s.command=="DELETE": return s.out(200,{})
        if m and m.group(1) in g.get("quota",[]): return s.out(403,{"error":{"message":"Listing releases quota exceeded."}})
        if m and g.get("submitted"): json.dump(g["submitted"],open(T+"/google.json","w")) # someone sends a change right after this answer
        if m and g.get("garbled"): return s.out(200,{"releases":[{"activeArtifacts":[{}]}]})
        if m: return s.out(200,{"releases":[{"releaseLifecycleState":"RELEASE_LIFECYCLE_STATE_"+st,"activeArtifacts":[{"versionCode":int(c)}]} for c,sts in g.get(m.group(1),{}).items() for st in sts.split()]})
        if s.path.endswith("/edits") and g.get("no_edit"): return s.out(200,{})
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
sed -i.bak -E 's/^( *versionName )"[^"]*"$/\1"1.0"/' "$G" && rm "$G.bak"
MIN=src/lib/store-app-minimum.json; printf '{\n  "minimum": "1",\n  "waiting": null\n}\n' > "$MIN"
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

# P1925_PART (used by --mutants): "a" = sections 1 and 2, "b" = 3 to 6, "c" = 7 and 8 (P1928); unset = everything.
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
src=open("scripts/lib/android_release.py").read(); pat=re.search(r're\.subn\(r"(\^\(\[ .*?)", rf',src).group(1)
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
if [ "${P1925_PART:-c}" = c ]; then
echo "7. a name per version (P1928)"
names() { git show "${1:-HEAD}:$G" | sed -nE 's/^ *version(Code|Name) "?([0-9.]+)"?$/\2/p' | tr '\n' ' '; }
reset; put "$G" 'versionName "1.0"' 'versionName "1.7"'; land "$G"; quiet "only another version name"
reset; echo "// code" >> "$JAVA"; git commit -qam "app change"; OUT="$(bash "$T/push-prepare.sh")"; is "code and name are raised together" "3 1.3 " "$(names)"; is "in one commit" "2 1.0 " "$(names HEAD^)"
reset; echo "// code" >> "$JAVA"; put "$G" 'versionCode 2' 'versionCode 4'; git commit -qam "raised by hand"; OUT="$(bash "$T/push-prepare.sh")"; is "a code raised by hand gets its name" "4 1.4 " "$(names)"
H=$(git rev-parse HEAD)
reset; echo "// code" >> "$JAVA"; git commit -qam "app change"; google '{"production":{"2":"PUBLISHED"},"meanwhile":"sed -i.bak s/versionCode\\ 2/versionCode\\ 5/ '"$G"' && git commit -qam newer"}'; bash "$T/push-prepare.sh" > /dev/null 2>&1; is "a newer code landed meanwhile stays" "5" "$(names | cut -d' ' -f1)"
git reset -q --hard "$H"; bash "$T/push-prepare.sh" > /dev/null; is "and only once" "$H" "$(git rev-parse HEAD)"
git reset -q --hard HEAD^; google '{"down":true}'; bash "$T/push-prepare.sh" > /dev/null; is "also with Google unreadable" "4 1.4 " "$(names)"
reset; echo "// code" >> "$JAVA"; put "$G" 'versionCode 2' 'versionCode 4'; land "$G" "$JAVA"; OUT="$(CP_ANDROID_TEST_BUNDLE=/dev/null ./scripts/android-release.sh --upload --sha "$(git rev-parse HEAD)")"; has "an upload under an old name is refused" "$OUT" "calls itself 1.0 instead of 1.4"

echo "8. a forced update (P1928)"
low() { git show "${1:-HEAD}:$MIN" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["minimum"],d["waiting"])'; }
force() { ./scripts/android-release.sh --force-update "$1" 2>&1; echo "rc=$?"; }
prep() { bash "$T/push-prepare.sh" 2>&1; }
record() { python3 - "$REC" "$1" "$2" <<'E'
import json,sys
d=json.load(open(sys.argv[1])); d["releases"].append({"versionCode":int(sys.argv[2]),"commit":sys.argv[3]}); json.dump(d,open(sys.argv[1],"w"))
E
land "$REC"; }
version() { echo "// v$1" >> "$JAVA"; sed -i.bak -E "s/^( *versionCode )[0-9]+$/\1$1/; s/^( *versionName )\"[^\"]*\"$/\1\"$2\"/" "$G"; rm "$G.bak"; land "$G" "$JAVA"; record "$1" "$(git rev-parse HEAD)"; }
waits() { local p d; p="$(push_says)"; d="$(day_says)"; has "$1: /day shows it as a problem" "$d" "CHECK cp.android problem Forced update waiting for version 4"; has "$1: /push gets exit 1" "$p" "rc=1"; has "$1: state for /push" "$p" "state=$2"; }
reset; version 4 1.4; V4=$(git rev-parse HEAD)
google '{"production":{"2":"PUBLISHED"},"internal":{"4":"PUBLISHED"}}'
has "version 2 cannot be required" "$(force 2)" "calls itself 1.0"; has "nor one never uploaded" "$(force 7)" "never uploaded"; is "nothing was written" "$V4" "$(git rev-parse HEAD)"
echo " " >> "$MIN"; has "open edits are left alone" "$(force 4)" "uncommitted edits"; git show "HEAD:$MIN" > "$MIN"
has "version 4 is recorded" "$(force 4)" "rc=0"; is "and the minimum stays" "1 4" "$(low)"; is "in the one file" "$MIN" "$(git show --name-only --format= HEAD)"; is "the tree is clean" "" "$(git status --porcelain)"
has "twice is refused" "$(force 4)" "already waits"; waits "just decided, not pushed" waiting
git push -q origin main; W=$(git rev-parse HEAD); waits "decided and pushed" waiting
for st in IN_REVIEW APPROVED_NOT_PUBLISHED NOT_APPROVED DRAFT; do google "{\"production\":{\"2\":\"PUBLISHED\",\"4\":\"$st\"}}"; OUT="$(prep)"; is "$st: not raised" "1 4" "$(low)"; has "$st: and it says why" "$OUT" "has not published version 4 yet"; has "$st: which is no failure" "$OUT" "rc=0"; done
waits "a draft at Google" prepared
google '{"down":true}'; OUT="$(prep)"; is "Google unreadable: not raised" "1 4" "$(low)"; has "and it says why" "$OUT" "still waiting"
waits "Google unreadable" unknown
google '{"production":{"4":"PUBLISHED"},"partial":["4"]}'; prep > /dev/null; is "published to a percentage: not raised" "1 4" "$(low)"
for st in IN_REVIEW QUEUED APPROVED_NOT_PUBLISHED NOT_SENT_FOR_REVIEW DRAFT NOT_APPROVED SOMETHING_NEW; do google "{\"production\":{\"4\":\"PUBLISHED $st\"}}"; prep > /dev/null; is "to a percentage, everyone $st: not raised" "1 4" "$(low)"; done
google '{"production":{"4":"PUBLISHED"},"partial":["4"],"submitted":{"production":{"4":"PUBLISHED IN_REVIEW"}}}'; prep > /dev/null; is "everyone sent between the two reads: not raised" "1 4" "$(low)"
waits "published, nothing owed" force-waiting
google '{"production":{"9":"PUBLISHED"}}'; prep > /dev/null; is "a live version nobody recorded: not raised" "1 4" "$(low)"; waits "and the wait is still shown" force-waiting
google '{"production":{"4":"PUBLISHED"}}'; OUT="$(prep)"; is "published: raised, with no app change" "1.4 None" "$(low)"; has "and the push says so" "$OUT" "FORCED UPDATE"
waits "raised, not pushed" force-waiting
H=$(git rev-parse HEAD); has "none takes back an unpushed raise" "$(force none)" "taken back"; is "to what is live" "1 None" "$(low)"; git reset -q --hard "$H"
google '{"down":true}'; prep > /dev/null; is "the push failed, now Google is unreadable: it waits again" "1 4" "$(low)"; git reset -q --hard "$H"
google '{"production":{"4":"PUBLISHED"},"meanwhile":"./scripts/android-release.sh --force-update off"}'; hasnt "off during a retry: the push does not say it forces" "$(prep)" "FORCED UPDATE"; is "and nobody is forced" "1 None" "$(low)"; git reset -q --hard "$H"
echo "// next" >> "$JAVA"; git commit -qam "app change"; google '{"production":{"4":"PUBLISHED"},"no_edit":1}'; prep > /dev/null 2>&1; is "an empty answer to the draft does not stop the version code" "5 1.5 " "$(names)"; git reset -q --hard "$H"
google '{"garbled":1}'; prep > /dev/null 2>&1; is "the push failed, now Google's answer makes no sense: it waits again" "1 4" "$(low)"; git reset -q --hard "$H"
google '{"production":{"4":"PUBLISHED"},"partial":["4"]}'; prep > /dev/null; is "the push failed, now only a percentage has it: it waits again" "1 4" "$(low)"; git reset -q --hard "$H"
git remote set-url origin "$T/nowhere"; prep > /dev/null; is "the same with the live main unreadable" "1 4" "$(low)"; git reset -q --hard "$H"
sed -i.bak 's/"refs\/heads\/main"\], cwd=MAIN, check=False, timeout=60/"refs\/heads\/main"], cwd=MAIN, check=False, timeout=0.000001/' scripts/lib/android_release.py; prep > /dev/null; is "the same when it hangs" "1 4" "$(low)"; git reset -q --hard "$H"; rm -f scripts/lib/android_release.py.bak; git remote set-url origin "$T/origin.git"; git reset -q --hard "$H"
google '{"production":{"4":"PUBLISHED"}}'; OUT="$(prep)"; is "the push failed, Google still has it: it stays raised" "$H" "$(git rev-parse HEAD)"; has "and the report still says so" "$OUT" "FORCED UPDATE"
git push -q origin main; quiet "on the live main it is done"
google '{"production":{"2":"PUBLISHED"}}'; has "a minimum above the live version is loud" "$(day_says)" "CHECK cp.android problem PEOPLE ARE STUCK"; has "and /push gets its state" "$(push_says)" "state=stuck"
google '{"production":{"3":"PUBLISHED"}}'; has "also when our record does not know the live version" "$(day_says)" "PEOPLE ARE STUCK"
google '{"production":{"4":"PUBLISHED"}}'; has "none does not lift a live one" "$(force none)" "nothing waits"; is "it stays" "1.4 None" "$(low)"
rm -f "$COMMON"/cp-android-live.json; echo '{"live": 2}' > "$COMMON/cp-android-live.json"; google '{"down":true}'; hasnt "an old answer never says stuck" "$(day_says)" "STUCK"
google '{"production":{"4":"DRAFT"}}'; has "nothing published at all is stuck too" "$(push_says)" "state=stuck"
google '{"production":{"4":"SOMETHING_NEW"}}'; hasnt "a state we do not know never says stuck" "$(push_says)" "state=stuck"
H=$(git rev-parse HEAD); git reset -q --hard "$W"; google '{"production":{"4":"PUBLISHED"}}'; hasnt "a checkout behind the live main lifts nothing" "$(day_says)" "lifted here"; has "and off refuses there" "$(force off)" "behind the live main"; is "changing nothing" "$W" "$(git rev-parse HEAD)"; git reset -q --hard "$H"
google '{"production":{"4":"PUBLISHED"}}'; has "off lifts it" "$(force off)" "lifted"; has "until it is pushed /day says so" "$(day_says)" "CHECK cp.android problem Forced update to version 1.4 is lifted here"; prep > /dev/null; is "and the same push raises nothing" "1 None" "$(low)"; git push -q origin main; quiet "lifted"
has "off again has nothing to do" "$(force off)" "nobody is forced"
git reset -q --hard "$W"; git push -qf origin main; has "none takes back a waiting one" "$(force none)" "taken back"; is "and nothing waits" "1 None" "$(low)"
git reset -q --hard "$W"; version 5 1.5; google '{"production":{"4":"PUBLISHED"}}'; has "a newer one replaces it, and says so" "$(force 5)" "instead of version 4"; has "an older one does not" "$(force 4)" "version 5 already waits"
git reset -q --hard "$W"; git push -qf origin main; version 5 1.5; google '{"production":{"5":"PUBLISHED"}}'; prep > /dev/null; is "a newer live version: the named one is required" "1.4 None" "$(low)"; has "a lower or equal one is refused" "$(force 4)" "the minimum is already 1.4"
git reset -q --hard "$W"; version 5 1.0; google '{"production":{"5":"PUBLISHED"}}'; OUT="$(prep)"; is "the live version has an old name: not raised" "1 4" "$(low)"; has "and it says why" "$OUT" "would lock out everyone"
echo "// next" >> "$JAVA"; git commit -qam "app change"; OUT="$(prep)"; is "and it does not stop the version code" "6 1.6 " "$(names)"; has "but the push reports it" "$OUT" "rc=1"
git reset -q --hard "$W"; git push -qf origin main; google '{"production":{"4":"PUBLISHED"},"meanwhile":"./scripts/android-release.sh --force-update off"}'; prep > /dev/null 2>&1; is "off while a push waits for Google wins" "1 None" "$(low)"
git reset -q --hard "$W"; echo "// next" >> "$JAVA"; git commit -qam "app change"; google '{"production":{"4":"PUBLISHED"}}'; touch "$COMMON/refuse-commit"; prep > /dev/null; rm "$COMMON/refuse-commit"
google '{"down":true}'; prep > /dev/null; is "a wait that cannot be settled does not stop the version code" "5 1.5 " "$(names)"

fi

echo "p1925: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
