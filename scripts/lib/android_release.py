"""scripts/lib/android_release.py: is a Google Play release of the Android app owed? (P1925)

Run through scripts/android-release.sh, which documents the commands and exit codes.

Terms. "App code" is the explicit list in app_code(): what ends up in the installed app, compared by
content between two commits. The record (android/play-releases.json, read from the main checkout's
HEAD) maps an uploaded version code to the commit it was built from, and nothing else: whether a
version is live is only ever Google's answer.

Rules that the canary (scripts/test-p1925-android-release.sh) removes one by one:
  R1 app-code list   R2 only PUBLISHED is live   R3 an unreadable Google is never "ok"
  R4 a live version missing from the record is unproven   R5 version bump against the newest upload
  R6 the finished bundle carries the generated app files and the production Firebase app id
  R7 only commits on origin/main, with its newest app code   R8 an upload note ends as Google says
  R9 the build packages match the lock file
  R10 each version has its own name (P1928)   R11 a forced update waits for Google, and can be taken back
Output contract (shell-safety.md): status lines carry no redirect or pipe tokens.
"""
import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile

PACKAGE = "com.claritypledge.app"
RECORD = "android/play-releases.json"
GRADLE = "android/app/android/app/build.gradle"
MINIMUM = "src/lib/store-app-minimum.json"  # P1928: the oldest version the site accepts, and one that waits
RULES = "src/lib/app-link-rules.json"
RULE_LISTS = ("paths", "prefixes", "fileExtensions", "withParam")  # what build.gradle reads
SCOPE = "https://www.googleapis.com/auth/androidpublisher"
INTERNAL, PRODUCTION = "internal", "production"
IN_REVIEW = ("IN_REVIEW", "QUEUED")
FURTHEST = ("PUBLISHED", "APPROVED_NOT_PUBLISHED") + IN_REVIEW + ("NOT_APPROVED", "NOT_SENT_FOR_REVIEW", "DRAFT", "UNSPECIFIED")


class Unproven(Exception):
    """The question could not be answered. Exit 2, never read as fine."""

    def __init__(self, message, http=None):
        super().__init__(message)
        self.http = http


class Refused(Exception):
    """The command must not go on. Exit 1."""


def run(args, cwd=None, check=True, **kw):
    p = subprocess.run(args, cwd=cwd, capture_output=True, text=True, **kw)
    if check and p.returncode != 0:
        raise Unproven(f"{args[0]} {args[1] if len(args) > 1 else ''} failed: {last_line(p.stderr or p.stdout)}")
    return p


def last_line(text):
    lines = [x for x in (text or "").strip().splitlines() if x.strip()]
    return re.sub(r"[<>|]", "", lines[-1])[:160] if lines else "no message"


try:
    COMMON = run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]).stdout.strip()
except Unproven:
    print("cp.android: unproven (not in a git checkout)")
    sys.exit(2)
MAIN = os.path.dirname(COMMON)  # the main checkout: the record and the signing files live there
CACHE = os.path.join(COMMON, "cp-android-live.json")
PENDING = os.path.join(COMMON, "cp-android-pending.json")


def git(*args, check=True):
    return run(["git", *args], cwd=MAIN, check=check).stdout


# --- app code (R1) ----------------------------------------------------------------------------------

def ships(path):
    if path == RULES:
        return True
    if not path.startswith("android/app/"):
        return False
    name = os.path.basename(path)
    if name in (".gitignore", ".npmrc", "README.md", "package-lock.json", "gradlew", "gradlew.bat"):
        return False
    return not re.search(r"/gradle/wrapper/|/src/(test|androidTest|apptest)/", path)


def drop_block(text, name):
    """Remove every `name { ... }`, braces counted outside quotes."""
    m = re.search(r"^[ \t]*" + name + r"[ \t]*\{", text, re.M)
    if not m:
        return text
    depth, i, quote = 1, m.end(), None
    while i < len(text) and depth:
        c = text[i]
        if quote:
            if c == "\\":
                i += 1
            elif c == quote:
                quote = None
        elif c in "'\"":
            quote = c
        elif text.startswith("/*", i):
            end = text.find("*/", i)
            i = end + 2 if end >= 0 else len(text)
            continue
        elif text.startswith("//", i):
            i = text.find("\n", i) if "\n" in text[i:] else len(text)
            continue
        elif c in "{}":
            depth += 1 if c == "{" else -1
        i += 1
    if depth:
        raise Unproven(f"could not read the {name} block of build.gradle")
    return drop_block(text[: m.start()] + text[i:], name)


def normal_gradle(text):
    text = drop_block(text, "apptest")
    keep = [x.rstrip() for x in text.splitlines()
            if x.strip() and not x.strip().startswith("//") and not re.match(r"\s*versionCode\s+\d+\s*(//.*)?$", x)
            and not re.match(r'\s*versionName\s+"[^"]*"\s*(//.*)?$', x)]
    return "\n".join(keep)


def app_code(commit):
    """path -> content identity, for everything that ships."""
    out = {}
    for line in git("ls-tree", "-r", commit, "--", "android/app", RULES).splitlines():
        meta, path = line.split("\t", 1)
        if not ships(path):
            continue
        if path == GRADLE:
            out[path] = normal_gradle(git("show", f"{commit}:{path}"))
        elif path == RULES:
            hand_back = json.loads(git("show", f"{commit}:{path}")).get("handBack", {})
            out[path] = json.dumps([hand_back.get(k) for k in RULE_LISTS])
        else:
            out[path] = meta
    if GRADLE not in out:
        raise Unproven(f"commit {commit[:9]} has no app code to compare")
    return out


def changed(a, b):
    x, y = app_code(a), app_code(b)
    return sorted(p for p in set(x) | set(y) if x.get(p) != y.get(p))


def version_code(commit):
    found = re.findall(r"^[ \t]*versionCode[ \t]+(\d+)[ \t]*(?://.*)?$", git("show", f"{commit}:{GRADLE}"), re.M)
    if len(found) != 1:
        raise Unproven(f"{len(found)} versionCode lines at {commit[:9]}, wanted one")
    return int(found[0])


# --- version names and the site's minimum (P1928) ------------------------------------------------------

def name_for(code):
    """What the app calls itself; the site knows an installed app by this name only."""
    return f"1.{code}"


def version_name(commit):
    found = re.findall(r'^[ \t]*versionName[ \t]+"([^"]*)"[ \t]*(?://.*)?$', git("show", f"{commit}:{GRADLE}"), re.M)
    if len(found) != 1 or not re.match(r"^\d+(\.\d+){0,3}$", found[0]):
        raise Unproven(f"no single readable versionName at {commit[:9]}")
    return found[0]


def below(a, b):
    """Is version name a older than b? Part by part, a missing part is 0, as the site compares (store-app.ts)."""
    x, y = [int(p) for p in a.split(".")], [int(p) for p in b.split(".")]
    n = max(len(x), len(y))
    return x + [0] * (n - len(x)) < y + [0] * (n - len(y))


def minimum_at(commit):
    """(the oldest version name the site accepts, the version code a forced update waits for or None)"""
    p = run(["git", "show", f"{commit}:{MINIMUM}"], cwd=MAIN, check=False)
    if p.returncode != 0:
        if git("ls-tree", commit, "--", MINIMUM).strip():
            raise Unproven(f"{MINIMUM} could not be read")
        return "1", None  # a commit from before the file
    try:
        d = json.loads(p.stdout)
        low, waiting = d["minimum"], d["waiting"]
    except (ValueError, KeyError, TypeError):
        raise Unproven(f"{MINIMUM} is not readable")
    if not isinstance(low, str) or not re.match(r"^\d+(\.\d+){0,3}$", low) or not (waiting is None or type(waiting) is int):
        raise Unproven(f"{MINIMUM} is not readable")
    return low, waiting


def head_blob(path):
    return run(["git", "rev-parse", "-q", "--verify", f"HEAD:{path}"], cwd=MAIN, check=False).stdout.strip() or "none"


def save_minimum(low, waiting, message, blob):
    """blob: the file as the caller read it, so a decision taken meanwhile is never overwritten."""
    if git("status", "--porcelain", "--", MINIMUM).strip():
        raise Refused(f"{MINIMUM} has uncommitted edits; nothing was changed")
    commit_to_main(message, MINIMUM, json.dumps({"minimum": low, "waiting": waiting}, indent=2) + "\n", blob)


# --- the record ---------------------------------------------------------------------------------------

def read_json(path):
    try:
        with open(path) as f:
            return json.load(f)
    except FileNotFoundError:
        return None
    except ValueError:
        raise Unproven(f"{os.path.basename(path)} is not readable")


def write_json(path, data):
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.replace(tmp, path)


def committed_record():
    p = run(["git", "show", f"HEAD:{RECORD}"], cwd=MAIN, check=False)
    if p.returncode != 0:
        raise Unproven(f"no {RECORD} in the main checkout")
    try:
        return {int(r["versionCode"]): r["commit"] for r in json.loads(p.stdout)["releases"]}
    except (ValueError, KeyError, TypeError):
        raise Unproven(f"{RECORD} is not readable")


def commit_to_main(message, path, content, blob=None):
    """Through the locked path, by content: the shared working file is not what gets committed. That file is
    then brought up to the commit, or the next ordinary commit would undo it, but never over someone's edit."""
    before = git("show", f"HEAD:{path}")
    blob = blob or head_blob(path)
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as f:
        f.write(content)
    try:
        p = run([os.path.join(MAIN, "scripts/git-ops.sh"), "commit-to-main", "--message", message, "--files", path,
                 "--content-file", f.name, "--expect-head-blob", blob], cwd=MAIN, check=False)
    finally:
        os.unlink(f.name)
    sys.stdout.write(p.stdout)
    sys.stderr.write(p.stderr)
    if p.returncode != 0 or git("show", f"HEAD:{path}") != content:
        raise Refused(f"the commit of {path} did not land (exit {p.returncode}); read the lines above")
    disk = os.path.join(MAIN, path)
    with open(disk) as f:
        untouched = f.read() == before
    if untouched:
        with open(disk, "w") as f:
            f.write(content)


def save_release(code, commit):
    rec = committed_record()
    if code in rec:
        return
    data = json.loads(git("show", f"HEAD:{RECORD}"))
    data["releases"].append({"versionCode": code, "commit": commit})
    commit_to_main(f"chore(android): record Google Play version {code}", RECORD, json.dumps(data, indent=2) + "\n")


def held(tracks):
    """Every version code on the tracks we read."""
    return {c for t in tracks.values() for c in t} if tracks else set()


def releases_known(tracks):
    """The record, plus an upload whose record commit is still owed. Google decides whether it happened;
    unreadable tracks (None) keep it, because a code that may be used is used."""
    rec, pend = committed_record(), read_json(PENDING)
    if pend and pend["versionCode"] not in rec and (tracks is None or pend["versionCode"] in held(tracks)):
        rec[pend["versionCode"]] = pend["commit"]
    return rec


def settle(tracks):
    """Finish the record commit of an upload that Google holds, or drop the note of one it does not."""
    pend = read_json(PENDING)
    if not pend or tracks is None:
        return
    if pend["versionCode"] in held(tracks):
        save_release(pend["versionCode"], pend["commit"])
    os.unlink(PENDING)


def upload_lock():
    """The open lock, or None while another session uploads."""
    lock = open(os.path.join(COMMON, "cp-android-upload.lock"), "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return None
    return lock


# --- Google -------------------------------------------------------------------------------------------

def test_base():
    """A fake Google, for the canary only: honoured for this Mac's own address and nothing else."""
    base = os.environ.get("CP_PLAY_API_BASE", "")
    if base and not re.match(r"^http://127\.0\.0\.1:\d+$", base):
        raise Refused("CP_PLAY_API_BASE may only name 127.0.0.1")
    return base


def service_account():
    v = os.environ.get("PLAY_RELEASE_SERVICE_ACCOUNT", "")
    if not v:
        try:
            with open(os.path.join(MAIN, ".env.local")) as f:
                for line in f:
                    m = re.match(r"\s*PLAY_RELEASE_SERVICE_ACCOUNT\s*=\s*[\"']?([^\"'\s]+)", line)
                    v = m.group(1) if m else v
        except FileNotFoundError:
            pass
    if not v:
        raise Unproven("Google Play access is not set up")
    return v


def readable(ask):
    """An answer that is not shaped as expected proves nothing; it is never a crash that skips what follows."""
    def asked(self):
        try:
            return ask(self)
        except (AttributeError, KeyError, TypeError, ValueError):
            raise Unproven("Google's answer could not be read")
    return asked


class Google:
    def __init__(self):
        self.base = test_base() or "https://androidpublisher.googleapis.com"
        if test_base():
            self.token = "fake"
            return
        try:
            p = run(["gcloud", "auth", "print-access-token", f"--impersonate-service-account={service_account()}",
                     f"--scopes={SCOPE}"], check=False, timeout=60, stdin=subprocess.DEVNULL)
        except (FileNotFoundError, subprocess.TimeoutExpired):
            raise Unproven("gcloud did not answer")
        self.token = p.stdout.strip()
        if p.returncode != 0 or not self.token:
            raise Unproven("the gcloud login could not borrow the Play access (try: gcloud auth login)")

    def call(self, method, path, body=None, data=None):
        headers = {"Authorization": f"Bearer {self.token}"}
        if body is not None:
            data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
        elif data is not None:
            headers["Content-Type"] = "application/octet-stream"
        elif method == "POST":
            data = b""
        req = urllib.request.Request(self.base + path, method=method, data=data, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=300 if data else 30) as r:
                raw = r.read()
            return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            try:
                why = json.loads(e.read())["error"]["message"]
            except (ValueError, KeyError, TypeError):
                why = ""
            raise Unproven(f"Google answered {e.code} {last_line(why) if why else ''}".strip(), http=e.code)
        except (urllib.error.URLError, OSError, ValueError):
            raise Unproven("Google Play could not be reached")

    @readable
    def states(self):
        """version code -> review state on production, without the long prefix. A code in two releases: the
        furthest one. Only this read tells "in review" from "live", and Google allows few of them ("Listing
        releases quota exceeded", seen 2026-12-25, limit undocumented): --check asks once,
        --prepare once and only while a forced update waits or is not pushed yet."""
        d = self.call("GET", f"/androidpublisher/v3/applications/{PACKAGE}/tracks/{PRODUCTION}/releases")
        out, self.pending = {}, set()  # pending: versions with a change that is not published, whatever its state
        for r in d.get("releases", []):
            state = r.get("releaseLifecycleState", "").replace("RELEASE_LIFECYCLE_STATE_", "")
            state = state if state in FURTHEST else "UNSPECIFIED"
            for a in r.get("activeArtifacts", []):
                code = int(a["versionCode"])
                if state != "PUBLISHED":
                    self.pending.add(code)
                if code not in out or FURTHEST.index(state) < FURTHEST.index(out[code]):
                    out[code] = state
        return out

    @readable
    def tracks(self):
        """track -> {version code: status}, read through a draft that is thrown away. It shows what was sent,
        never whether Google has approved it."""
        app = f"/androidpublisher/v3/applications/{PACKAGE}/edits"
        edit = self.call("POST", app, body={})["id"]
        try:
            return {t: {int(c): r.get("status", "") for r in self.call("GET", f"{app}/{edit}/tracks/{t}").get("releases", [])
                        for c in r.get("versionCodes", [])} for t in (INTERNAL, PRODUCTION)}
        finally:
            try:
                self.call("DELETE", f"{app}/{edit}")
            except Unproven:
                pass  # an abandoned draft changes nothing


def ask_states():
    """(states, None) or (None, why not)."""
    try:
        return Google().states(), None
    except Unproven as e:
        return None, str(e)


def ask_tracks(lock=None):
    """(tracks, None) or (None, why not). A new draft cancels an open one of the same account, so this
    needs the upload lock: the caller's, or its own."""
    mine = None if lock else upload_lock()
    if not lock and not mine:
        return None, "another session is uploading the app right now"
    try:
        return Google().tracks(), None
    except Unproven as e:
        return None, str(e)
    finally:
        if mine:
            mine.close()


# --- commands -------------------------------------------------------------------------------------------

def tip_of_main():
    try:
        p = run(["git", "ls-remote", "origin", "refs/heads/main"], cwd=MAIN, check=False, timeout=60)
    except subprocess.TimeoutExpired:
        raise Unproven("the live main could not be read in time")
    sha = p.stdout.split("\t")[0].strip()
    if p.returncode != 0 or not re.match(r"^[0-9a-f]{40}$", sha):
        raise Unproven("the live main could not be read")
    if run(["git", "cat-file", "-e", f"{sha}^{{commit}}"], cwd=MAIN, check=False).returncode != 0:
        git("fetch", "-q", "origin", "main")
    return sha


def standing(tip, rec, states, tracks, live):
    """Where the newest upload with main's app code is. (state word, version code or 0, sentence)"""
    # Only versions above the live one: Google cannot go back, so reverted code needs a new version.
    same = [c for c in sorted(rec, reverse=True) if c > live and not changed(rec[c], tip)]
    if version_code(tip) > max(rec):  # main carries a raised code: that one is to be built, whatever is older
        same = []
    if not same and tracks is None:
        return "unknown", 0, "no version with it has been built"
    if not same:
        return "not-built", 0, "no version with it has been built; the next /push builds one"
    code = same[0]
    prod = (states or {}).get(code)
    if prod in IN_REVIEW:
        return "in-review", code, f"version {code} is in review at Google"
    if prod == "NOT_APPROVED":
        return "refused", code, f"Google refused version {code}; the reason is in Play Console"
    if prod == "APPROVED_NOT_PUBLISHED":
        return "approved", code, f"version {code} is approved and waits to be published in Play Console"
    if prod in ("DRAFT", "NOT_SENT_FOR_REVIEW"):
        return "prepared", code, f"version {code} is prepared in Play Console and not sent to Google"
    if tracks is None:
        return "unknown", code, f"version {code} was uploaded, where it stands is unknown"
    if code in tracks[PRODUCTION]:
        return "unknown", code, f"version {code} was sent to production; how far it got is in Play Console"
    internal = tracks[INTERNAL].get(code)
    if internal == "completed":
        return "waiting", code, f"version {code} is in internal testing and waits for your yes"
    if internal:
        return "unknown", code, f"version {code} is in internal testing as {internal}; look in Play Console"
    return "unknown", code, f"version {code} was uploaded, but Google does not list it"


def live_version(states):
    """R2: only what Google calls PUBLISHED on production is live. Kept, for when Google cannot be read."""
    live = max((c for c, s in states.items() if s == "PUBLISHED"), default=None)
    if live is None:
        raise Unproven("Google lists no published version")
    write_json(CACHE, {"live": live})
    return live


def force_waits(tip):
    """(version, what a forced update or its lifting still waits for), or None. The decision is read from the main checkout (it is made
    after a push), whether it is done from origin/main."""
    (low, waiting), (tip_low, tip_waiting) = minimum_at("HEAD"), minimum_at(tip)
    if (low, waiting) == minimum_at(git("merge-base", "HEAD", tip).strip()):  # nothing decided here, only behind the live main
        low, waiting = tip_low, tip_waiting
    if below(low, tip_low):
        return int(tip_low.split(".")[-1]), f"Forced update to version {tip_low} is lifted here, but people are still asked to update until the next /push"
    if waiting is not None and below(tip_low, name_for(waiting)):
        return waiting, f"Forced update waiting for version {waiting}: it takes effect with the first /push after Google has published it to everyone"
    if below(tip_low, low):
        return int(low.split(".")[-1]), f"Forced update waiting for version {low.split('.')[-1]}: the minimum is raised here and goes out with the next /push"
    return None


def check():
    tip = tip_of_main()
    waits = force_waits(tip)
    seen, failed = {}, None  # seen: the live version, only when Google named it just now
    try:
        rc, words, state = owed(tip, seen)
    except Unproven as e:
        failed = e
        rc, words, state = 2, f"unproven ({e})", None
    low, stuck = minimum_at(tip)[0], False
    if seen:
        rec = releases_known(None)
        stuck = below(version_name(rec[seen["live"]]) if seen["live"] in rec else name_for(seen["live"]), low)
    if failed and not waits and not stuck:
        raise failed
    if stuck:
        force = f"PEOPLE ARE STUCK: the site asks for version {low}, Google's live version {seen['live']} is older"
        state = f"state=stuck version={seen['live']} live={seen['live']} tip={tip}"
    elif waits:
        force = waits[1]
        state = state or f"state=force-waiting version={waits[0]} live={seen.get('live', 0)} tip={tip}"
    else:
        print(f"cp.android: {'ok ' if rc == 0 else ''}{words}")
        if state:
            print(state)
        return rc
    print(f"cp.android: {force}; {words}")  # first, because /day cuts the line off
    print(state)
    return 1


def owed(tip, seen):
    """(exit code, sentence, state line for /push or None)"""
    states, why = ask_states()
    if states is not None:
        if "UNSPECIFIED" not in states.values():
            seen["live"] = 0  # nothing published at all: whoever the site asks to update is stuck
        seen["live"] = live = live_version(states)
    else:
        live = (read_json(CACHE) or {}).get("live")
        if live is None:
            raise Unproven(why)
    rec = releases_known(None)
    if live not in rec:  # R4
        raise Unproven(f"version {live} is live, but {RECORD} does not say which commit it is; add it there if it was uploaded by hand")
    diff = changed(rec[live], tip)
    if not diff:
        if why:  # R3
            raise Unproven(f"{why}; app code matches version {live}, the last one seen live")
        return 0, f"version {live} is live and has all app code of {tip[:9]}", None
    why_tracks = None
    state, code, words = standing(tip, rec, states, None, live)
    if state == "unknown":  # a draft is opened only when the review states leave the question open
        tracks, why_tracks = ask_tracks()
        state, code, words = standing(tip, releases_known(tracks), states, tracks, live)
    n = len(diff)
    why = why or why_tracks
    tail = f" (Google not fully readable now: {why})" if why else ""
    return 1, f"Android release owed: {n} app file{'s' if n > 1 else ''} changed since live version {live}; {words}{tail}", f"state={state} version={code} live={live} tip={tip}"


def changes():
    """What a release of main would bring to people: the commits behind the owed line."""
    tip = tip_of_main()
    live = (read_json(CACHE) or {}).get("live")
    rec = releases_known(None)
    if live not in rec:
        raise Unproven("run --check first")
    diff = changed(rec[live], tip)
    print(f"App changes since live version {live}:")
    for line in git("log", "--format=%h %cs %s", f"{rec[live]}..{tip}", "--", *diff).splitlines() if diff else []:
        sha = line.split(" ", 1)[0]
        if changed(f"{sha}^", sha):  # the shared files also change for the website only
            print("  " + line)
    print("Files:")
    for p in diff:
        print("  " + p)
    return 0


def not_yet(waiting):
    """Why a forced update to this version cannot take effect now, or None: nobody may be stuck behind it (R11)."""
    google = Google()
    # The tracks first: a change to "everyone" sent between the two reads then shows as not complete, or as in review.
    (tracks, why), states = ask_tracks(), google.states()
    live = live_version(states)
    if live < waiting:
        return f"Google has not published version {waiting} yet, live is {live}"
    rec, name = releases_known(None), name_for(waiting)
    if live not in rec:
        raise Unproven(f"version {live} is live, but {RECORD} does not say which commit it is")
    if below(version_name(rec[live]), name):
        raise Refused(f"live version {live} calls itself {version_name(rec[live])}, so a minimum of {name} would lock out everyone")
    if live in google.pending:  # published to a percentage, and "to everyone" is what the draft would show already
        return f"a change to version {live} is not published yet"
    if why:
        raise Unproven(why)
    if tracks[PRODUCTION].get(live) != "completed":  # a release to a percentage is published too
        return f"version {live} is not available to everyone yet"
    return None


def raise_minimum():
    """A waiting forced update takes effect. One raised by an earlier run whose push failed is checked again, and
    waits again if Google no longer backs it."""
    blob = head_blob(MINIMUM)
    low, waiting = minimum_at("HEAD")
    try:
        tip = "HEAD" if low == "1" else tip_of_main()
    except Unproven:
        tip = "refs/remotes/origin/main"  # as last seen: a raise nobody could re-check must not stay
    tip_low = minimum_at(tip)[0]
    raised = below(tip_low, low)
    if waiting is None and not raised:
        return
    target = int(low.split(".")[-1]) if waiting is None else waiting
    name, failed = name_for(target), None
    try:
        reason = not_yet(target)
    except (Refused, Unproven) as e:
        reason, failed = str(e), e
    if reason:
        if raised:
            save_minimum(tip_low, target, f"fix(android): version {target} is not required yet", blob)
        if failed:
            raise failed
        print(f"android prepare: Forced update waiting: {reason}")
        return
    if waiting is not None:
        save_minimum(low if below(name, low) else name, None, f"feat(android): the site asks for app version {name} or newer", blob)
    elif head_blob(MINIMUM) != blob:
        print("android prepare: the forced update was changed meanwhile; this push carries that change")
        return
    print(f"android prepare: FORCED UPDATE: version {target} is published, this push makes older versions than {name} update")


def force_update(what):
    """The founder's decision, recorded. Nobody notices anything until raise_minimum() and a push."""
    if run(["git", "merge-base", "--is-ancestor", tip_of_main(), "HEAD"], cwd=MAIN, check=False).returncode != 0:
        raise Refused("this checkout is behind the live main, so it may not know what is forced now; update it (git pull) and run this again. Nothing was changed")
    blob = head_blob(MINIMUM)
    low, waiting = minimum_at("HEAD")
    if what == "off":
        if (low, waiting) == ("1", None):
            print("android force-update: nobody is forced and nothing waits")
            return 0
        save_minimum("1", None, "fix(android): no app version is forced to update", blob)
        print("android force-update: lifted; it reaches people with the next push")
        return 0
    if what == "none":
        tip_low = minimum_at(tip_of_main())[0]
        if waiting is None and not below(tip_low, low):
            print("android force-update: nothing waits (--force-update off lifts one that is live)")
            return 0
        save_minimum(tip_low if below(tip_low, low) else low, None, "chore(android): the waiting forced update is taken back", blob)
        print("android force-update: taken back, older versions can stay")
        return 0
    code, rec = int(what), releases_known(None)
    if code not in rec:
        raise Refused(f"version {code} was never uploaded")
    if version_name(rec[code]) != name_for(code):
        raise Refused(f"version {code} calls itself {version_name(rec[code])}; the site cannot tell it from older ones")
    if not below(low, name_for(code)):
        raise Refused(f"the minimum is already {low}")
    if waiting is not None and waiting >= code:
        raise Refused(f"version {waiting} already waits" + ("" if waiting == code else "; take it back first with --force-update none"))
    save_minimum(low, code, f"chore(android): version {code} will be required once Google has published it", blob)
    print(f"android force-update: recorded for version {code}{f', instead of version {waiting}' if waiting else ''}; nothing changes for anyone until Google has published it and a push follows")
    return 0


def set_version(code, message):
    """The version code and its name (R10), in one commit."""
    if git("status", "--porcelain", "--", GRADLE).strip():
        raise Refused("build.gradle has uncommitted edits; the version code was not raised")
    blob = head_blob(GRADLE)  # before reading it, so a version another session commits meanwhile stays
    if version_code("HEAD") > code:
        raise Refused(f"another session raised the version code to {version_code('HEAD')} meanwhile; nothing was changed")
    text = git("show", f"HEAD:{GRADLE}")
    text, n = re.subn(r"^([ \t]*versionCode[ \t]+)\d+(?=[ \t]*(?://.*)?$)", rf"\g<1>{code}", text, flags=re.M)
    text, m = re.subn(r'^([ \t]*versionName[ \t]+)"[^"]*"(?=[ \t]*(?://.*)?$)', rf'\g<1>"{name_for(code)}"', text, flags=re.M)
    if (n, m) != (1, 1):
        raise Refused("the versionCode and versionName lines could not be changed")
    commit_to_main(message, GRADLE, text, blob)


def prepare(again):
    failed = None
    try:
        raise_minimum()
    except (Refused, Unproven) as e:  # never in the way of the version code
        print(f"android prepare: Forced update still waiting: {e}")
        failed = e if isinstance(e, Refused) else None
    rc = prepare_version(again)
    if failed:
        raise failed
    return rc


def prepare_version(again):
    rec, cur = committed_record(), version_code("HEAD")
    if not again and not read_json(PENDING) and cur <= max(rec) and not changed(rec[max(rec)], "HEAD"):
        print(f"android prepare: no app change since version {max(rec)}, nothing to raise")
        return 0
    owed_record = None
    lock = upload_lock()
    tracks, why = ask_tracks(lock)
    if lock:  # while another session uploads, the note is that session's
        try:
            settle(tracks)
        except Refused as e:  # the record can wait for the next run, a version code cannot
            owed_record = e
        lock.close()
    rec = releases_known(tracks)
    newest = max(rec)
    used = max({newest} | held(tracks))  # Google may know one we never recorded
    if cur > used and not again:
        known = f"nothing to raise, but Google could not say whether version {cur} is used ({why})" if why else f"version {cur} is not used yet, nothing to raise"
    elif not changed(rec[newest], "HEAD") and not again:  # R5: the newest upload, never the live version
        known = f"no app change since version {newest}, nothing to raise"
    else:
        known = None
    if known:
        print(f"android prepare: {known}")
        if cur > used and version_name("HEAD") != name_for(cur):  # raised by hand; harmless should Google know the code
            set_version(cur, f"chore(android): version {cur} is named {name_for(cur)}")
            print(f"android prepare: version {cur} is now named {name_for(cur)}")
        if owed_record:
            raise owed_record
        return 0
    new = max(used, cur) + 1
    set_version(new, f"chore(android): versionCode {new}, app code changed since {newest}")
    print(f"android prepare: raised the version code to {new}, named {name_for(new)}")
    if owed_record:
        raise owed_record
    return 0


def packages_match(sha):
    want = json.loads(git("show", f"{sha}:android/app/package-lock.json"))["packages"]
    have = read_json(os.path.join(MAIN, "android/app/node_modules/.package-lock.json"))
    if not have:
        raise Refused("the app's build packages are not installed (android/app: npm ci, after the founder's ok)")
    have = have["packages"]
    bad = [k for k, v in want.items() if k and (k in have or not v.get("optional")) and (k not in have or have[k].get("version") != v.get("version") or have.get(k, {}).get("integrity") != v.get("integrity"))]
    bad += [k for k in have if k and k not in want]
    if bad:
        raise Refused(f"the installed build packages do not match the lock file ({len(bad)}, first: {bad[0]}); ask before npm ci")


def firebase_app_id(path):
    d = read_json(path)
    for c in (d or {}).get("client", []):
        info = c["client_info"]
        if info["android_client_info"]["package_name"] == PACKAGE:
            return info["mobilesdk_app_id"]
    raise Refused(f"no Firebase settings for {PACKAGE} at .private/android/google-services.json")


def verify_bundle(aab, app_id):
    """R6: a bundle without these builds and signs without an error, and never rings."""
    with zipfile.ZipFile(aab) as z:
        names = set(z.namelist())
        for need in ("base/assets/capacitor.config.json", "base/assets/capacitor.plugins.json", "base/assets/native-bridge.js",
                     "base/assets/public/index.html", "base/resources.pb"):
            if need not in names:
                raise Refused(f"the bundle lacks {need}; nothing was uploaded")
        if app_id.encode() not in z.read("base/resources.pb"):
            raise Refused("the bundle does not carry the production Firebase settings, so it could not ring; nothing was uploaded")


def build(sha, services):
    """A signed bundle from a clean checkout of sha. Returns (path, cleanup)."""
    fake = os.environ.get("CP_ANDROID_TEST_BUNDLE")
    if test_base():
        if not fake:
            raise Refused("the canary must name a bundle")
        return fake, lambda: None
    packages_match(sha)
    tree = os.path.join(tempfile.mkdtemp(prefix="cp-android-"), "src")

    def cleanup():
        run(["git", "worktree", "remove", "--force", tree], cwd=MAIN, check=False)
        shutil.rmtree(os.path.dirname(tree), ignore_errors=True)

    try:
        git("-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", tree, sha)
        app = os.path.join(tree, "android/app")
        os.symlink(os.path.join(MAIN, "android/app/node_modules"), os.path.join(app, "node_modules"))
        shutil.copy(services, os.path.join(app, "android/app/google-services.json"))
        env = {**os.environ, "CI": "1"}
        env.setdefault("JAVA_HOME", "/opt/homebrew/opt/openjdk@21")
        env.setdefault("ANDROID_SDK_ROOT", "/opt/homebrew/share/android-commandlinetools")
        steps = [(["npx", "--no-install", "cap", "sync", "android"], app, "generating the app files"),
                 (["./gradlew", "-q", "--no-daemon", ":app:testStoreReleaseUnitTest"], os.path.join(app, "android"), "the app's unit tests"),
                 (["bash", "android/proof/build-store-bundle.sh"], tree, "building and signing")]
        for args, cwd, name in steps:
            print(f"android upload: {name}", flush=True)
            if subprocess.run(args, cwd=cwd, env=env).returncode != 0:
                raise Refused(f"{name} failed; nothing was uploaded")
        return os.path.join(app, "android/app/build/outputs/bundle/storeRelease/app-store-release.aab"), cleanup
    except BaseException:
        cleanup()
        raise


def upload(sha):
    lock = upload_lock()
    if lock is None:
        raise Refused("another session is uploading the app right now")
    tip = tip_of_main()
    if run(["git", "merge-base", "--is-ancestor", sha, tip], cwd=MAIN, check=False).returncode != 0:  # R7
        raise Refused(f"{sha[:9]} is not on origin/main; only pushed code is released")
    sha = git("rev-parse", "--verify", f"{sha}^{{commit}}").strip()
    if changed(sha, tip):
        raise Refused(f"origin/main has newer app code than {sha[:9]}; run --check and use its tip")
    tracks, why = ask_tracks(lock)
    if why:
        raise Unproven(why)
    settle(tracks)
    code = version_code(sha)
    if code in releases_known(tracks) or code in held(tracks):
        raise Refused(f"version code {code} is already used; run --prepare (--again when the app code is unchanged), push, then upload")
    if version_name(sha) != name_for(code):  # R10
        raise Refused(f"version {code} calls itself {version_name(sha)} instead of {name_for(code)}; run --prepare, push, then upload")
    services = os.path.join(MAIN, ".private/android/google-services.json")
    app_id = firebase_app_id(services)
    aab, cleanup = build(sha, services)
    try:
        verify_bundle(aab, app_id)
        with open(aab, "rb") as f:
            data = f.read()
        g, app = Google(), f"/androidpublisher/v3/applications/{PACKAGE}"
        edit = g.call("POST", f"{app}/edits", body={})["id"]
        got = g.call("POST", f"/upload{app}/edits/{edit}/bundles?uploadType=media", data=data).get("versionCode")
        if got != code:
            raise Refused(f"Google read version code {got}, the commit says {code}; nothing was released")
        g.call("PUT", f"{app}/edits/{edit}/tracks/{INTERNAL}",
               body={"track": INTERNAL, "releases": [{"versionCodes": [str(code)], "status": "completed"}]})
        write_json(PENDING, {"versionCode": code, "commit": sha})  # before the one call that cannot be undone
        try:
            g.call("POST", f"{app}/edits/{edit}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW")
        except Unproven as e:
            if e.http and 400 <= e.http < 500:  # a clear no; anything else may have gone through
                os.unlink(PENDING)
                raise Refused(f"{e}; nothing was released")
            raise
    finally:
        cleanup()
    print(f"android upload: version {code} from {sha[:9]} is in internal testing")
    try:
        save_release(code, sha)
        os.unlink(PENDING)
    except Refused as e:  # the upload stands; the note stays and the next --prepare finishes the record
        print(f"android upload: the record is not committed yet, the next run finishes it: {e}")
    return 0


def main(argv):
    mode = argv[0] if argv else ""
    tag = "cp.android" if mode == "--check" else f"android {mode.lstrip('-') or 'release'}"
    try:
        if argv == ["--check"]:
            return check()
        if argv == ["--changes"]:
            return changes()
        if argv in (["--prepare"], ["--prepare", "--again"]):
            return prepare("--again" in argv)
        if len(argv) == 2 and argv[0] == "--force-update" and re.match(r"^(none|off|[1-9]\d{0,5})$", argv[1]):
            return force_update(argv[1])
        if len(argv) == 3 and argv[:2] == ["--upload", "--sha"] and re.match(r"^[0-9a-f]{40}$", argv[2]):
            return upload(argv[2])
        print("usage: android-release.sh --check, --changes, --prepare [--again], --force-update (version code, none or off), or --upload --sha (full commit)", file=sys.stderr)
        return 2
    except Refused as e:
        print(f"{tag}: refused: {e}")
        return 1
    except (Unproven, subprocess.TimeoutExpired) as e:
        print(f"{tag}: unproven ({e})")
        return 2
    except Exception as e:  # never a bare traceback: its exit 1 would read as "owed"
        print(f"{tag}: unproven (unexpected {type(e).__name__}: {last_line(str(e))})")
        return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
