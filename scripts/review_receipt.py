#!/usr/bin/env python3
"""Review receipts for the end-of-build review standard (P1505).

A receipt records that an independent review covered a file AS THE REVIEWERS SAW IT.
The flow binds the receipt to that exact content:

    review_receipt.py snapshot -- <file>...          # BEFORE reviewing: prints a snapshot path
    ...run the reviewers on those files...
    review_receipt.py write --snapshot <path> --evidence <ask-model output>...
    review_receipt.py check <file>...                # exit 0 = every file reviewed as it is now
    review_receipt.py waive --reason <text> -- <file>...   # founder said skip review (hook uses this)
    review_receipt.py tally --snapshot <path> --kind finish|spec [--after <earlier snapshot>]
        --prompt-file <prompt> --reviewer gemini=ok --reviewer glm=ok --reviewer codex='skipped (one file)'
        --reviewer opus='not triggered' [--evidence <ok output>...] [--failed-run <failed output>...]
        (--defects <defects.json> | --no-defects)          # P1734: at triage, BEFORE any fix
    review_receipt.py resolve --snapshot <path> --id <id> --as fixed|disproved --how <text>   # P1766
    review_receipt.py tally --abandoned <snapshot> --reason <text>   # a snapshot taken by mistake
    review_receipt.py tally --show [--snapshot <path>] [--last N]

P1734 — the tally. One record per review round in <git-common-dir>/.review-tallies, written at
triage so it survives a fix that voids the round's receipt. It names an outcome for each of the
four reviewers (gemini, glm, codex, opus), one row per attempt read from the ask-model headers,
and one row per distinct defect with who raised it. A snapshot records the session that took it
(CLAUDE_CODE_SESSION_ID); `write`, the `waive` CLI and spec_review_stamp.py `write` refuse while
any snapshot the SAME session took of overlapping files has no tally. Snapshots with no session
(taken before P1734, or by a shell without the id) never block. The Stop hook's founder waiver
never refuses: it waives, then writes `waived` tally records (tally_waived).

`write` refuses (exit 1) when:
  - no evidence file is a successful ask-model run (first line `ASK-MODEL: ... verified=served|
    accepted-only ... exit=0`) written AFTER the snapshot — an old output on disk does not count;
  - none of those valid runs comes from gemini or codex (P1630): openrouter and local runs count
    only alongside one. The vendor is the FIRST field of the header line, nothing else;
  - any file changed since the snapshot. A fix applied after a review is unreviewed code:
    re-snapshot and re-review it;
  - nothing would be recorded;
  - the job is not finished (P1766): two clean rounds in a row on every code file, no open serious bug.
    `tally` and `resolve` print the verdict: FINISH, CONTINUE, HOLD (round 10, founder), INCOMPLETE.
It records the SNAPSHOT's hashes, never the files' later content. This is accident prevention,
not a security boundary: an agent determined to forge a receipt can.

Only the LATEST record per file counts, so reverting a file to content reviewed long ago is not
a pass. A review of the same content in another worktree counts here too (P1984, `_borrowed`). Deleted files are skipped (there is nothing left to review). Receipts are JSON lines in
<git-common-dir>/.review-receipts (shared by worktrees, appended under an flock). Paths are
classified LEXICALLY (the link, not its target). The Stop hook
(.claude/hooks/verify-before-stop.py) imports this module, so these rules live in one place.
"""
import calendar
import contextlib
import fcntl
import importlib.util
import functools
import hashlib
import json
import os
import posixpath
import re
import subprocess
import sys
import tempfile
import time

RECEIPTS_NAME = ".review-receipts"
SNAPSHOT_DIR = ".review-snapshots"
EVIDENCE_RE = re.compile(r"^ASK-MODEL: .*verified=(served|accepted-only)\b.*\bexit=0\s*$")
VENDOR_RE = re.compile(r"^ASK-MODEL: vendor=(\S+)")
# At least one valid evidence run must come from one of these (P1630). Other vendors are extra.
FLOOR_VENDORS = {"gemini", "codex"}
DELETED = "deleted"
# P1734 tally.
TALLY_NAME = ".review-tallies"
CONTENT_DIR = ".review-tally-content"
SESSIONS_SUBDIR = "sessions"
SESSION_ENV = "CLAUDE_CODE_SESSION_ID"
SLOTS = ("gemini", "glm", "codex", "opus")
# "glm" is the key of the OpenRouter extra reviewer, whichever model fills it (not a GLM since 2026-12-24).
SLOT_LABEL = {"gemini": "Gemini", "glm": "OpenRouter reviewer", "codex": "Codex", "opus": "Opus"}
MODEL_BRANDS = {"deepseek": "DeepSeek", "glm": "GLM", "gpt": "GPT"}
# A /finish criteria subagent ran in the same round: a peer for uniqueness, never a verdict row.
CRITERIA_PEER = "criteria"
VENDOR_SLOT = {"gemini": "gemini", "openrouter": "glm", "codex": "codex", "local": "extra"}
OUTCOME_RE = re.compile(r"^(ok|failed \([^()]+\)|missing \([^()]+\)|skipped \([^()]+\)|not triggered)$")
DEFECT_STATES = ("verified", "unverified", "dropped")
SEVERITIES = ("LOW", "MEDIUM", "HIGH")
HEADER_FIELD_RE = re.compile(r"(\w+)=(\S+)")
BUILDER_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
GLM_STATES = ("allowed", "skipped-embargo", "skipped-unknown", "skipped-private")
GLM_SKIP_OUTCOME = {
    "skipped-embargo": "skipped (embargo)",
    "skipped-unknown": "skipped (unknown disclosure)",
    "skipped-private": "skipped (private path)",
}
BLAST_LEVELS = ("low", "normal", "high")
SNAPSHOT_LOCK = ".review-snapshots.lock"
TIER3_EXACT_SCRIPTS = {
    "scripts/git-ops.sh",
    "scripts/ship-gates.sh",
    "scripts/pre-commit-checks.sh",
    "scripts/review_receipt.py",
    "scripts/spec_review_stamp.py",
    "scripts/finish-skip-check.sh",
}
SPEC_PATH_RE = re.compile(r"(?<![A-Za-z0-9_/:.-])((?:\./)?(?:\.[A-Za-z0-9_-]+|[A-Za-z0-9_-]+)(?:/[A-Za-z0-9_.*{}-]+)+)")
PNUM_RE = re.compile(r"(?<![A-Za-z0-9])p(\d+)(?![0-9])", re.IGNORECASE)
_GIT_ENV_DROP = ("GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR")
_SPEC_STAMP_MOD = None


def _git(cwd, *args):
    # Resolve the repo from the FILE's location, never from an inherited git environment
    # (a hook or another git process may have exported one pointing elsewhere).
    env = {k: v for k, v in os.environ.items() if k not in _GIT_ENV_DROP}
    try:
        out = subprocess.run(["git", "-C", cwd, *args], capture_output=True, text=True, timeout=5, env=env)
    except Exception:
        return None
    return out.stdout.strip() if out.returncode == 0 else None


@functools.lru_cache(maxsize=256)
def _repo_of_dir(d):
    """(toplevel, common_dir) for a directory, cached — one git call per directory."""
    out = _git(d, "rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir")
    if not out:
        return None
    parts = out.splitlines()
    if len(parts) != 2:
        return None
    return os.path.realpath(parts[0]), parts[1]


def locate(path):
    """Return (receipts_file, key) for a file inside a git repo, else None.
    key = "<worktree toplevel>::<relpath>": receipts are per worktree, so another worktree
    reviewing its own version of the same path does not invalidate this one.
    The relpath is lexical: a symlink is classified by where it sits, not where it points;
    a symlinked parent directory falls back to its resolved location."""
    path = os.path.abspath(path)
    d = os.path.dirname(path)
    while d and not os.path.isdir(d):
        d = os.path.dirname(d)
    if not d:
        return None
    repo = _repo_of_dir(os.path.realpath(d))
    if not repo:
        return None
    top, common = repo
    rel = None
    for cand in (path, os.path.join(os.path.realpath(os.path.dirname(path)), os.path.basename(path))):
        if cand.startswith(top + os.sep):
            rel = os.path.relpath(cand, top)
            break
    if rel is None:
        unresolved_top = os.path.abspath(d)
        while unresolved_top and os.path.realpath(unresolved_top) != top:
            parent = os.path.dirname(unresolved_top)
            if parent == unresolved_top:
                return None
            unresolved_top = parent
        rel = os.path.relpath(path, unresolved_top)
    return os.path.join(common, RECEIPTS_NAME), top + "::" + rel


def fingerprint(path):
    try:
        if os.path.islink(path):
            # The link AND what it points at: editing code through a link changes the hash.
            target = os.readlink(path)
            try:
                with open(path, "rb") as f:
                    body = hashlib.sha256(f.read()).hexdigest()
            except (FileNotFoundError, NotADirectoryError):
                # The link itself exists (and is hashed by its target string); only the target
                # is missing or runs through a file. Never a deletion (P1664 review round 2, Codex).
                body = "dangling"
            return "link:" + target + ":" + body
        with open(path, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()
    except (FileNotFoundError, NotADirectoryError):
        # NotADirectoryError: a parent directory was replaced by a file (a refactor), so the
        # path no longer exists; it is a deletion, not an unreadable file (P1664 review, Codex).
        return DELETED
    except Exception:
        return None


def _latest(receipts_file):
    """rel -> the hash in the most recent record for it (reviewed or waived)."""
    latest = {}
    try:
        with open(receipts_file) as f:
            for line in f:
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                if isinstance(rec, dict) and isinstance(rec.get("files"), dict):
                    latest.update(rec["files"])
    except FileNotFoundError:
        pass
    return latest


def _lending(receipts_file):
    """What one worktree may take over from another (P1984), as (newest, own_at, held, buggy):
    newest: relpath -> (line, hash) of the newest real review in any worktree. A waiver is not one, it
    is the founder's word for one checkout. own_at: key -> line of its latest record or serious bug.
    held: every (key, hash) recorded. buggy: every (relpath, hash) a serious bug was found in. Lines are appended under a lock, so line order is time.
    A take-back that does not say which content was bad (written before P1984) counts as the last line."""
    newest, own_at, held, buggy = {}, {}, set(), set()
    try:
        with open(receipts_file) as f:
            for n, line in enumerate(f):
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                if not isinstance(rec, dict) or not isinstance(rec.get("files"), dict):
                    continue
                bad = rec.get("buggy")
                own_at.update(dict.fromkeys(rec["files"], n if "buggy" in rec or not rec.get("reopened") else float("inf")))
                own_at.update(dict.fromkeys(rec.get("found_in") or [], n))
                held.update(rec["files"].items())
                buggy.update((b[0], b[1]) for b in bad or [])
                if FLOOR_VENDORS & set(rec.get("vendors") or []):  # what `write` asks of a receipt
                    newest.update({k.split("::", 1)[-1]: (n, h) for k, h in rec["files"].items()})
    except FileNotFoundError:
        pass
    return newest, own_at, held, buggy


def _borrowed(key, h, lending):
    """True when a review done in another worktree covers content `h` of this checkout too: it is the
    newest review of the path anywhere, nothing was recorded here since, this checkout did not already
    move on from that content (old content put back is still not a pass), and no serious bug was found
    in it."""
    newest, own_at, held, buggy = lending
    rel = key.split("::", 1)[1]
    at, reviewed = newest.get(rel, (-1, None))
    return (h is not None and reviewed == h and at > own_at.get(key, -1)
            and (key, h) not in held and (rel, h) not in buggy)


def unreviewed(paths, borrow=True):
    """Paths (as given) whose current content neither this checkout's latest receipt covers nor one it
    may borrow (_borrowed; not with borrow=False). Skipped: files outside a git repo, and deleted files."""
    out, cache = [], {}
    for p in paths:
        loc = locate(p)
        if not loc:
            continue
        h = fingerprint(p)
        if h == DELETED:
            continue
        if h is None:
            # Unreadable (permissions, a directory, an I/O error). Never "reviewed as-is": a
            # missing receipt is also None, and None == None used to pass it (P1664).
            out.append(p)
            continue
        receipts_file, rel = loc
        if receipts_file not in cache:
            cache[receipts_file] = _latest(receipts_file), _lending(receipts_file)
        latest, lending = cache[receipts_file]
        own = latest.get(rel)
        if own != h and not (borrow and _borrowed(rel, h, lending)):
            out.append(p)
    return out


def _append(receipts_file, rec):
    with open(receipts_file, "a+") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            _end_line(f)
            f.write(json.dumps(rec, separators=(",", ":")) + "\n")
            f.flush()
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


def _group(files):
    """{receipts_file: {rel: (path, hash)}}; skips files outside a repo."""
    groups = {}
    for p in files:
        loc = locate(p)
        if not loc:
            print(f"review_receipt: skipped (not in a git repo): {p}", file=sys.stderr)
            continue
        h = fingerprint(p)
        if h is None:
            raise OSError(f"cannot read {p}")
        groups.setdefault(loc[0], {})[loc[1]] = (os.path.abspath(p), h)
    return groups


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _deleted_tracked(path):
    """True for a file git knows (in HEAD or the index) that was deleted from disk — a real
    deletion /finish legitimately passes along, unlike a path that never existed."""
    path = os.path.abspath(path)
    d = os.path.dirname(path)
    while d and not os.path.isdir(d):
        d = os.path.dirname(d)
    repo = _repo_of_dir(os.path.realpath(d)) if d else None
    if not repo:
        return False
    rel = os.path.relpath(os.path.join(os.path.realpath(os.path.dirname(path)) if os.path.isdir(os.path.dirname(path)) else os.path.dirname(path), os.path.basename(path)), repo[0])
    return _git(repo[0], "cat-file", "-e", "HEAD:" + rel) is not None or bool(_git(repo[0], "ls-files", "--", rel))


ROUND_WINDOW_DAYS = 7  # the information line only; it stops nothing since P1766
RULE = "p1766"
ROUND_LIMIT = 10  # counted rounds before an unfinished job is held for the founder
JOB_WINDOW_DAYS = 30
MIN_TEXT = 20  # shortest accepted why / how / held answer
RESOLUTIONS_NAME = ".review-resolutions"
INSTRUCTION_FILES = {"CLAUDE.MD", "AGENTS.MD", "GEMINI.MD", "SKILL.MD"}
FUTURE_SKEW_SECONDS = 3600  # a snapshot dated further ahead than this is clock skew, not a round
CLOCK_ENV = "REVIEW_RECEIPT_NOW"  # test-only clock for the 7-day count window; never stored


def _now_epoch():
    override = os.environ.get(CLOCK_ENV)
    if override:
        try:
            return calendar.timegm(time.strptime(override, "%Y-%m-%dT%H:%M:%SZ"))
        except ValueError:
            pass
    return time.time()


def _warn(msg):
    """Write a line to stderr; nothing it raises may escape. A closed stderr is None, and
    print(file=None) would write to STDOUT, so that case is skipped explicitly."""
    try:
        if sys.stderr is not None:
            print(msg, file=sys.stderr, flush=True)
    except Exception:
        # A failed write leaves text in the stream's buffer, and the interpreter's exit flush
        # would turn that into exit status 120. Drop the stream so the exit code stays ours.
        try:
            sys.stderr = None
        except Exception:
            pass


def _file_identity(path, dircache=None):
    """realpath(dirname) + basename: a symlinked root is the same place, a symlink file stays
    distinct from its target, and another worktree's path differs. `dircache` memoizes the
    realpath per directory within one count."""
    path = os.path.abspath(path)
    d = os.path.dirname(path)
    if dircache is None:
        real = os.path.realpath(d)
    else:
        real = dircache.get(d)
        if real is None:
            real = dircache[d] = os.path.realpath(d)
    return real + os.sep + os.path.basename(path)


def _snapshot_identities(body, dircache):
    """File identities of a snapshot's well-formed entries ([path, fingerprint] with a str path);
    anything else is ignored, the snapshot may still match on its other entries."""
    out = set()
    groups = body.get("groups")
    if not isinstance(groups, dict):
        return out
    for m in groups.values():
        if not isinstance(m, dict):
            continue
        for v in m.values():
            if (isinstance(v, (list, tuple)) and len(v) == 2
                    and isinstance(v[0], str) and isinstance(v[1], str)):
                out.add(_file_identity(v[0], dircache))
    return out


def _count_rounds(groups, new_name, now, session=None):
    """The round number of the new snapshot: 1 + the number of distinct earlier snapshots in
    direct or chain (their union, by snapshot name), over snapshots from the last 7 days (by
    recorded ts).
    direct: snapshots that share a file with the new one (store of every repo in `groups`).
    chain: with a session, the connected component of the new snapshot among that session's
    snapshots, two being connected when they share a file; it also reads the session index files,
    which reach a snapshot stored in another repo's store. Unreadable snapshots are skipped."""
    dircache = {}
    mine = {_file_identity(v[0], dircache) for m in groups.values() for v in m.values()}
    cutoff = now - ROUND_WINDOW_DAYS * 86400
    mtime_floor = time.time() - (ROUND_WINDOW_DAYS + 1) * 86400  # slack: ts, not mtime, decides
    future_limit = now + FUTURE_SKEW_SECONDS
    seen = {new_name}
    store_paths = []
    for rf in groups:
        store = os.path.join(os.path.dirname(rf), SNAPSHOT_DIR)
        if not os.path.isdir(store):
            continue
        for name in os.listdir(store):
            if name in seen or not name.endswith(".json"):
                continue
            seen.add(name)
            store_paths.append(os.path.join(store, name))

    def load(p):  # (session, identities, repos) of an in-window snapshot, else None
        try:
            if not os.path.isfile(p) or os.path.getmtime(p) < mtime_floor:
                return None
            body = _load_snapshot(p)
            ts = calendar.timegm(time.strptime(body["ts"], "%Y-%m-%dT%H:%M:%SZ"))
            if ts < cutoff or ts > future_limit:
                return None
            repos = [k for k in body["groups"] if isinstance(k, str)]
            return (body.get("session") or body.get("chain_session")), _snapshot_identities(body, dircache), repos
        except Exception:
            return None

    direct = set()  # names of earlier snapshots sharing a file with this one
    pending = []  # (name, identities) of this session's earlier snapshots
    queue = list(groups) if session else []  # receipts files whose repo's session index is still to read
    for p in store_paths:
        r = load(p)
        if r is None:
            continue
        if r[1] & mine:
            direct.add(os.path.basename(p))
        if session and r[0] == session:
            pending.append((os.path.basename(p), r[1]))
            queue.extend(r[2])
    done = set()
    while queue:  # each index once; a same-session snapshot adds the repos it names
        rf = queue.pop()
        idx = os.path.join(os.path.dirname(rf), SNAPSHOT_DIR, SESSIONS_SUBDIR, _safe_id(session) + ".txt")
        if idx in done:
            continue
        done.add(idx)
        try:
            with open(idx, errors="surrogateescape") as f:  # a bad byte spoils one line, not the index
                lines = f.read().splitlines()
        except Exception:  # unreadable: skip this index only
            continue
        for line in lines:
            line = line.strip()
            name = os.path.basename(line)
            if not line or name in seen:
                continue
            r = load(line)
            if r is None:  # a corrupt line must not claim a name a valid line elsewhere carries
                continue
            seen.add(name)
            if r[0] == session:
                pending.append((name, r[1]))
                queue.extend(r[2])
    chain, comp, changed = set(), set(mine), True
    while changed:
        changed, rest = False, []
        for name, ids in pending:
            if ids & comp:
                comp |= ids
                chain.add(name)
                changed = True
            else:
                rest.append((name, ids))
        pending = rest
    return 1 + len(direct | chain)  # each earlier snapshot once, whichever way it was reached


@contextlib.contextmanager
def _snapshot_locks(groups, chain_session=None):
    """Acquire exclusive flocks in fixed global order (per-session lock if chain_session is set,
    then every repo's snapshot lock in deterministic sorted order) so concurrent contenders —
    including same-session cross-repo callers on disjoint stores — serialize cleanly."""
    by_real = {}
    for rf in groups:
        c = os.path.dirname(rf)
        by_real.setdefault(os.path.realpath(c), c)
    handles = []
    try:
        if chain_session:
            uid = os.getuid() if hasattr(os, "getuid") else 0
            lock_dir = os.path.join(os.path.expanduser("~"), ".cache", "claritypledge", "review-locks")
            try:
                os.makedirs(lock_dir, mode=0o700, exist_ok=True)
            except OSError:
                lock_dir = os.path.join(tempfile.gettempdir(), f"cp-review-locks-{uid}")
                os.makedirs(lock_dir, mode=0o700, exist_ok=True)
            sess_hash = hashlib.sha256(chain_session.encode("utf-8")).hexdigest()[:24]
            sess_lock = os.path.join(lock_dir, f"sess-{sess_hash}.lock")
            sf = open(sess_lock, "a+")
            handles.append(sf)
            fcntl.flock(sf, fcntl.LOCK_EX)
        for real in sorted(by_real):
            f = open(os.path.join(by_real[real], SNAPSHOT_LOCK), "a+")
            handles.append(f)
            fcntl.flock(f, fcntl.LOCK_EX)
        yield
    finally:
        for f in reversed(handles):
            try:
                fcntl.flock(f, fcntl.LOCK_UN)
            finally:
                f.close()

def _round_info(groups, snap_name, chain_session=None):
    """The 7-day count, for information. Never stops anything and never raises."""
    try:
        n = _count_rounds(groups, snap_name, _now_epoch(), chain_session)
    except Exception as e:
        _warn(f"review round count unavailable ({type(e).__name__}: {e})")
        return
    _warn(f"review round {n} on these files ({ROUND_WINDOW_DAYS} days)")


def _hold_message(groups):
    """(why this job is held for the founder, or None; its recorded rounds) (P1766). Reading more never
    finishes a job, so an unreadable store lets the snapshot through; `write` is the one that fails closed."""
    keys = _code_keys(groups)
    if not keys:
        return None, []
    try:
        rounds = _job_rounds(groups)
        v = _verdict(rounds, keys)
    except Exception as e:
        _warn(f"review job state unavailable ({type(e).__name__}: {e})")
        return None, []
    seen = [r["name"] for r in rounds if not r["done"]]
    if v["verdict"] != "HOLD":
        return None, seen
    return ((f"HOLD: {v['counted']} review rounds and this job is not clean ({v['why']}). Nothing was written. "
            "Ask the founder one product question: cut that part or delay? Then "
            "snapshot --after-hold \"<the founder's answer>\" -- FILE... (P1766)"), seen)


def cmd_snapshot(argv):
    usage = "usage: review_receipt.py snapshot [--after-hold TEXT] -- FILE..."
    head, files = (argv[:argv.index("--")], argv[argv.index("--") + 1:]) if "--" in argv else (argv, [])
    held_answer, bare, i = None, [], 0
    while i < len(head):
        if head[i] == "--continued-to":
            _warn(usage + " (--continued-to is gone: the round count no longer asks. A held job takes "
                  "--after-hold \"<the founder's answer>\")")
            return 2
        if head[i] == "--after-hold":
            if held_answer is not None:  # a second value would silently replace the first
                _warn(usage + " (--after-hold given twice)")
                return 2
            held_answer = (head[i + 1] if i + 1 < len(head) else "").strip()
            if len(held_answer) < MIN_TEXT:
                _warn(usage + f" (--after-hold needs the founder's answer, {MIN_TEXT}+ characters)")
                return 2
            i += 2
        else:
            bare.append(head[i])
            i += 1
    if "--" not in argv:
        if any(t.startswith("--") for t in bare):  # a mistyped flag, not a file
            _warn(usage)
            return 2
        files = bare
    elif bare:  # anything before -- other than --after-hold TEXT is a mistake
        _warn(usage)
        return 2
    if not files:
        _warn(usage)
        return 2
    # A path that does not exist is a caller mistake (e.g. a whole file list passed as ONE
    # argument by an unsplit shell variable), never a "deleted" file to snapshot silently.
    missing = [p for p in files if not os.path.lexists(p) and not _deleted_tracked(p)]
    if missing:
        print("review_receipt: REFUSED — no such file: " + ", ".join(missing)
              + " (pass each path as its own argument)", file=sys.stderr)
        return 1
    groups = _group(files)
    if not groups:
        print("review_receipt: REFUSED — none of these files is in a git repo", file=sys.stderr)
        return 1
    receipts_file = next(iter(groups))
    snap_dir = os.path.join(os.path.dirname(receipts_file), SNAPSHOT_DIR)
    session = _session()
    chain_session = _chain_session()
    # The nonce makes two identical snapshots taken in the same second two rounds (P1734). The
    # commit is the one the reviewers read: a co-tenant can move HEAD before the tally runs.
    first_top = next(iter(next(iter(groups.values())))).split("::", 1)[0]
    body = {"ts": _now(), "session": session, "nonce": os.urandom(8).hex(),
            "head": _git(first_top, "rev-parse", "HEAD"),
            "groups": {rf: {rel: list(v) for rel, v in m.items()} for rf, m in groups.items()}}
    if session is None and chain_session is not None:
        body["chain_session"] = chain_session
    if _code_keys(groups):
        body["rule"] = RULE
        body["heads"] = {t: _git(t, "rev-parse", "HEAD") for t in sorted(_snap_tops(body))}
        body["tns"] = time.time_ns()  # orders a job's rounds; `ts` only has whole seconds
    with _snapshot_locks(groups, chain_session):
        hold, seen = _hold_message(groups)
        if seen:
            body["seen"] = seen  # rounds recorded before this one began: one review is never two rounds
        if hold and held_answer is None:
            _warn(hold)
            return 3
        if hold:
            body["held_answer"] = held_answer[:500]
        elif held_answer is not None:
            _warn("review_receipt: this job is not held; --after-hold ignored")
        blob = json.dumps(body, sort_keys=True)
        snap_name = hashlib.sha256(blob.encode()).hexdigest()[:16] + ".json"
        path = os.path.join(snap_dir, snap_name)
        _round_info(groups, snap_name, chain_session)
        if not session:
            _warn(f"review_receipt: WARNING — {SESSION_ENV} is unset, so this snapshot records no session "
                  "and the tally can never be enforced for it (P1734).")
        os.makedirs(snap_dir, exist_ok=True)
        tmp = os.path.join(snap_dir, f".tmp-{os.getpid()}-{os.urandom(4).hex()}")
        try:
            with open(tmp, "w") as f:
                f.write(blob)
            os.replace(tmp, path)
        except Exception:
            if os.path.exists(tmp):
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
            raise
        if chain_session or len(groups) > 1:
            # Indexed under every repo the snapshot covers, so a later write/count in any of them sees it.
            # If indexing fails after the snapshot was published, remove the orphaned JSON so the caller
            # never leaves an unreturned snapshot behind.
            try:
                for rf in groups:
                    idx_dir = os.path.join(os.path.dirname(rf), SNAPSHOT_DIR, SESSIONS_SUBDIR)
                    os.makedirs(idx_dir, exist_ok=True)
                    _append_line(os.path.join(idx_dir, _safe_id(chain_session or "none") + ".txt"), path)
            except Exception:
                try:
                    os.unlink(path)
                except OSError:
                    pass
                raise
    print(path)
    return 0


# ---- P1766: a job's rounds and when they are enough ------------------------------------------

def _is_prose(rel):
    """Documents. Files that tell agents how to behave are not prose, whatever their extension."""
    parts = posixpath.normpath(_norm_rel(rel)).split("/")
    return (parts[-1].lower().endswith(".md") and not any(p.startswith(".") for p in parts)
            and parts[-1].upper() not in INSTRUCTION_FILES)


def _code_keys(groups):
    return {k for m in (groups or {}).values() for k in m if not _is_prose(k.split("::", 1)[-1])}


def _defect_rel(file_, tops):
    """A defect's file as a repo-relative path, so `./a/../b.sh` and an absolute path mean the file."""
    file_ = re.sub(r"(#L|:)\d+[-:,#L\d]*$", "", file_.replace("`", "").strip())
    rel = posixpath.normpath(_norm_rel(file_))
    for top in sorted(tops, key=len, reverse=True):
        if rel.startswith(top + "/"):
            return rel[len(top) + 1:]
    return rel


def _defect_id(d):
    return hashlib.sha256(f"{d.get('summary')}|{d.get('file')}|{d.get('line')}".encode()).hexdigest()[:8]


def _counts(d, body):
    """A serious finding that counts: HIGH after triage, and verified, or unverified on a Tier 3 file.
    One in a document the reviewers were given never counts."""
    if d.get("severity") != "HIGH" or d.get("state") not in ("verified", "unverified"):
        return False
    rel = _defect_rel(d.get("file") or "", _snap_tops(body))
    held = {k.split("::", 1)[-1] for k in _snap_keys(body)}
    if _is_prose(rel) and rel in held:
        return False
    return d["state"] == "verified" or _is_tier3_path(rel)


def _resolutions(common):
    """(snapshot, defect id) -> ("fixed" | "disproved", reviewers who had raised it). A line that cannot be read resolves nothing."""
    out = {}
    try:
        with open(os.path.join(common, RESOLUTIONS_NAME)) as f:
            fcntl.flock(f, fcntl.LOCK_SH)
            for line in f:
                try:
                    r = json.loads(line)
                    if r.get("as") in ("fixed", "disproved"):
                        out[(r["snapshot"], r["id"])] = (r["as"], r.get("raisers"))
                except Exception:
                    continue
    except FileNotFoundError:
        pass
    return out


def _receipted(receipts_file):
    """The snapshots a receipt was written from."""
    out = set()
    try:
        with open(receipts_file, errors="replace") as f:
            for line in f:
                try:
                    out.add(json.loads(line).get("snapshot"))
                except Exception:
                    continue
    except FileNotFoundError:
        pass
    return out - {None}


def _waivers(receipts_file):
    """Founder waivers: (nanoseconds or None, ts, files). A line that cannot be read waives nothing."""
    out = []
    try:
        with open(receipts_file, errors="replace") as f:
            for line in f:
                try:
                    r = json.loads(line)
                    if r.get("waived"):
                        at = r.get("tns")
                        out.append((at if isinstance(at, int) else None, str(r.get("ts") or ""), set(dict(r["files"]))))
                except Exception:
                    continue
    except FileNotFoundError:
        pass
    return out


def _job_rounds(groups):
    """The reviewed /finish rounds of the job these files belong to, oldest first (P1766): tallies of
    rule-marked snapshots from the last 30 days that share a non-prose file. Any session, any branch;
    a key holds its worktree. `done` = not newer than the last receipt or founder waiver among them: it
    no longer counts as a round, but a bug in it stays open until it is resolved or waived."""
    keys = _code_keys(groups)
    cutoff = _now_epoch() - JOB_WINDOW_DAYS * 86400
    rounds, done_tns, held_tns, stores, waivers_of = [], 0, 0, {}, {}
    for rf in groups:
        common = os.path.dirname(rf)
        store = os.path.join(common, SNAPSHOT_DIR)
        if not os.path.isdir(store):
            continue
        stores[common] = (_tallies(common), _resolutions(common))
        receipted = _receipted(rf)
        paths = {n: os.path.join(store, n) for n in os.listdir(store) if n.endswith(".json")}
        for p in _indexed_elsewhere(common):  # a snapshot of several repos lives in the first one's store
            paths.setdefault(os.path.basename(p), p)
        for name, p in paths.items():
            try:
                if os.path.getmtime(p) < cutoff - 86400:
                    continue
                body = _load_snapshot(p)
                if body.get("rule") != RULE or calendar.timegm(time.strptime(body["ts"], "%Y-%m-%dT%H:%M:%SZ")) < cutoff:
                    continue
                mine, tops = _code_keys(body.get("groups")), _snap_tops(body)
                tns, owner = int(body["tns"]), _snapshot_common(p)
            except Exception:
                continue  # unreadable: no round, so never a clean one
            if owner not in stores:  # outside the try: an unreadable store of another repo stops the caller
                stores[owner] = (_tallies(owner), _resolutions(owner))
            rec, done_resolved = stores[owner][0].get(name), stores[owner][1]
            found = {t + "::" + _defect_rel(d["file"], tops)
                     for d in (rec or {}).get("defects") or [] if _counts(d, body) for t in tops}
            if not (mine | found) & keys:  # a bug named in one of these files counts wherever it was raised
                continue
            shares = bool(mine & keys)
            # A founder waiver covers the files it names: all of them ends the job, some accept only theirs.
            accepted = set()
            for g in body["groups"]:  # every repo the round covers
                waivers = waivers_of.setdefault(g, _waivers(g) if g not in waivers_of else None)
                accepted.update(*[f for at, ts, f in waivers if (at > tns if at else ts >= body["ts"])])
            if shares and (name in receipted or mine <= accepted):
                done_tns = max(done_tns, tns)
            if not rec or rec.get("status") != "reviewed" or rec.get("kind") != "finish":
                continue
            if shares and body.get("held_answer"):
                held_tns = max(held_tns, tns)
            highs = []
            for d in rec.get("defects") or []:
                if _counts(d, body):
                    did = _defect_id(d)
                    rel = _defect_rel(d["file"], tops)
                    how, raisers = done_resolved.get((name, did), (None, None))
                    if how == "disproved" and raisers != len(d.get("raised_by") or {}):
                        how = None  # another reviewer has raised it since
                    highs.append({"id": did, "rel": rel, "summary": d.get("summary") or "",
                                  "inside": rel in {k.split("::", 1)[-1] for k in _snap_keys(body)},
                                  "as": how
                                  or ("waived" if any(t + "::" + rel in accepted for t in tops) else None)})
            live = [h for h in highs if h["as"] != "disproved"]
            ran = any((rec.get("reviewers") or {}).get(v) == "ok" for v in FLOOR_VENDORS)
            rounds.append({"name": name, "tns": tns, "keys": mine, "groups": body["groups"], "shares": shares, "highs": highs, "live": live,
                           "open": [h for h in live if h["as"] is None],
                           "clean": ran and not live, "incomplete": not ran and not live,
                           "codex": (rec.get("reviewers") or {}).get("codex") == "ok",
                           "seen": set(body.get("seen") or [])})
    rounds = sorted({r["name"]: r for r in rounds}.values(), key=lambda r: r["tns"])
    for r in rounds:
        r["done"] = r["tns"] <= done_tns or not r["shares"]
        r["budget"] = r["tns"] >= held_tns
    return rounds


def _indexed_elsewhere(common):
    """Snapshot paths in this repo's session index that live in another repo's store."""
    d, own, out = os.path.join(common, SNAPSHOT_DIR, SESSIONS_SUBDIR), os.path.join(common, SNAPSHOT_DIR), set()
    for n in os.listdir(d) if os.path.isdir(d) else []:
        with open(os.path.join(d, n), errors="replace") as f:
            out.update(p for p in (l.strip() for l in f) if p and os.path.dirname(p) != own and os.path.exists(p))
    return out


def _verdict(rounds, keys):
    """FINISH | CONTINUE | HOLD | INCOMPLETE for a snapshot holding the non-prose `keys`."""
    rels = {k.split("::", 1)[-1] for k in keys}
    live = [r for r in rounds if not r["done"]]
    counted = [r for r in live if not r["incomplete"]]
    # A bug on a file left out of these keys waits for the next review that holds the file.
    opened = [h for r in rounds for h in r["open"] if h["rel"] in rels or (r["shares"] and not h["inside"])]
    n = sum(r["budget"] for r in counted)
    out = {"verdict": "CONTINUE", "counted": n, "open": opened, "why": ""}
    missing = sorted(k.split("::", 1)[-1] for k in keys - counted[-2]["keys"]) if len(counted) > 1 else []
    if opened:
        out["why"] = "open serious bug " + ", ".join(f"{h['id']} ({h['rel']})" for h in opened)
    elif len(counted) < 2 or not (counted[-1]["clean"] and counted[-2]["clean"]):
        out["why"] = "needs two clean rounds in a row"
    elif counted[-2]["name"] not in counted[-1]["seen"]:
        out["why"] = "the last round started before the one before it was recorded; review once more"
    elif missing:
        out["why"] = "needs two clean rounds in a row on every file; the earlier one did not hold " + ", ".join(missing)
    elif live[-1]["incomplete"]:
        out["why"] = "neither Gemini nor Codex ran in the last round"
    else:
        out["verdict"] = "FINISH"
        return out
    if n >= ROUND_LIMIT and (opened or not counted[-1]["clean"]):
        out["verdict"] = "HOLD"
    elif live and live[-1]["incomplete"]:
        out["verdict"] = "INCOMPLETE"
    return out


def _reopen(body, rounds):
    """A serious bug recorded after a receipt of its file: take that receipt back, and every receipt of
    the same content in another worktree. The content is noted even when no receipt holds it, so a
    later review elsewhere is not borrowed here while the bug is open (P1984)."""
    found = [(r, h) for r in rounds for h in r["open"]]
    tops = _snap_tops(body)
    keys = {t + "::" + h["rel"] for _, h in found for t in tops}
    for rf in body["groups"]:
        latest, (_, own_at, _, known) = _latest(rf), _lending(rf)
        # The content the round read, not today's: today's may already hold the fix.
        buggy = {(h["rel"], g[k][1] if k in g else fingerprint(k.replace("::", os.sep, 1)))
                 for r, h in found for g in [r["groups"].get(rf) or {}]
                 for k in {x.split("::", 1)[0] + "::" + h["rel"] for x in g}}
        new = {(rel, h) for rel, h in buggy if h not in (None, DELETED)} - known
        hit = {k: "reopened" for k, h in latest.items()
               if h != "reopened" and (k in keys or (k.split("::", 1)[-1], h) in new)}
        new |= {(k.split("::", 1)[-1], latest[k]) for k in hit} - known  # a receipt taken back is not lent either
        if hit or new or keys - set(own_at):
            rec = {"ts": _now(), "files": hit, "buggy": sorted(new), "found_in": sorted(keys)}
            _append(rf, dict(rec, reopened=", ".join(h["id"] for _, h in found)) if hit else rec)
        if hit:
            print("REOPENED: do not ship, no longer reviewed: " + ", ".join(sorted({k.split("::", 1)[-1] for k in hit})))


def _print_job(body):
    """After a tally or resolve: open bugs, the same-file notice and the verdict. The verdict is for the
    job's newest round, so resolving an old bug never says FINISH for files a later round added."""
    keys = _code_keys(body.get("groups"))
    if body.get("rule") != RULE or not keys:
        return
    try:
        rounds = _job_rounds(body["groups"])
        _reopen(body, rounds)
        newest = max((r for r in rounds if not r["done"]), key=lambda r: r["tns"], default=None)
        if newest and newest["tns"] > body["tns"]:
            rounds, keys = _job_rounds(newest["groups"]), newest["keys"]
        v = _verdict(rounds, keys)
    except Exception as e:
        _warn(f"review job state unavailable ({type(e).__name__}: {e})")
        return
    last = [r for r in rounds if not r["incomplete"] and not r["done"]][-3:]
    for f in sorted(set.intersection(*[{h["rel"] for h in r["live"]} for r in last])) if len(last) == 3 else []:
        print(f"NOTICE: {f} had a serious bug three rounds in a row. Remove before redesign: did the founder ask "
              "for this part, does something else already cover it, would a person hit it?")
    print("VERDICT: " + v["verdict"] + (f" ({v['why']})" if v["why"] else "")
          + f" [{v['counted']} of {ROUND_LIMIT} rounds]")


def _changed_since(body):
    """Did any reviewed file, or the commit they were read at, change since this snapshot?"""
    for m in (body.get("groups") or {}).values():
        for path, h in m.values():
            if fingerprint(path) != h:
                return True
    for top, then in (body.get("heads") or {}).items():
        now = _git(top, "rev-parse", "HEAD")
        if then and now and now != then:
            return True
    return False


def cmd_resolve(argv):
    usage = ("usage: review_receipt.py resolve --snapshot PATH --id ID --as fixed|disproved --how TEXT "
             f"({MIN_TEXT}+ characters)")
    opts, i = {}, 0
    while i < len(argv):
        if argv[i] not in ("--snapshot", "--id", "--as", "--how") or argv[i] in opts or i + 1 >= len(argv):
            _warn(usage)
            return 2
        opts[argv[i]] = argv[i + 1].strip()
        i += 2
    if len(opts) != 4 or opts["--as"] not in ("fixed", "disproved") or len(opts["--how"]) < MIN_TEXT:
        _warn(usage)
        return 2
    snap = opts["--snapshot"]
    try:
        body = _load_snapshot(snap)
    except Exception:
        print(f"review_receipt: REFUSED (resolve) — cannot read snapshot {snap}", file=sys.stderr)
        return 1
    _c, misplaced = snapshot_store_check(snap, body)
    common, base = _snapshot_common(snap), os.path.basename(snap)
    rec = None if misplaced else _tallies(common).get(base)
    if not rec or rec.get("status") != "reviewed":
        print("review_receipt: REFUSED (resolve) — " + (misplaced or f"{base} has no reviewed tally"), file=sys.stderr)
        return 1
    ids = {_defect_id(d): len(d.get("raised_by") or {}) for d in rec.get("defects") or [] if _counts(d, body)}
    if opts["--id"] not in ids:
        print(f"review_receipt: REFUSED (resolve) — {opts['--id']} is not a counted serious bug of {base} "
              f"(its ids: {', '.join(sorted(ids)) or 'none'})", file=sys.stderr)
        return 1
    if opts["--as"] == "fixed" and not _changed_since(body):
        print("review_receipt: REFUSED (resolve) — nothing changed since that review, so nothing is fixed "
              "(commit the fix if it is in another file; if the claim was wrong, --as disproved)", file=sys.stderr)
        return 1
    try:
        _append_line(os.path.join(common, RESOLUTIONS_NAME), json.dumps(
            {"ts": _now(), "session": _session(), "snapshot": base, "id": opts["--id"], "as": opts["--as"],
             "how": opts["--how"][:500], "raisers": ids[opts["--id"]]}, separators=(",", ":")))
    except OSError as e:
        print(f"review_receipt: REFUSED (resolve) — cannot record it ({e})", file=sys.stderr)
        return 1
    print(f"review_receipt: {opts['--id']} recorded as {opts['--as']}")
    _print_job(body)
    return 0


# ---- P1734: sessions, snapshots and the tally store ----------------------------------------

def _session():
    return (os.environ.get(SESSION_ENV) or "").strip() or None


def _chain_session():
    """Chain key for P1743/P1753 rolling-subset round counting across harnesses.
    P1734 tally enforcement remains strictly scoped to CLAUDE_CODE_SESSION_ID (_session())."""
    s = _session()
    if s:
        return s
    codex = (os.environ.get("CODEX_THREAD_ID") or "").strip()
    if codex:
        return "codex-" + codex
    dsh = (os.environ.get("DSH_SESSION_ID") or "").strip()
    if dsh:
        return "dsh-" + dsh
    return None


def _dsh_model_from_patch(path):
    """Read agent-default-model from a DSH cordis.patch.yml using stdlib regex only."""
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError:
        return None
    lines = text.splitlines()
    # Block form:
    # - id: agent-default-model
    #   config:
    #     model: gemini-4-neon
    in_block = False
    block_indent = 0
    for ln in lines:
        stripped = ln.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(ln) - len(ln.lstrip(" "))
        if not in_block:
            if re.match(r"^-\s*id\s*:\s*['\"]?agent-default-model['\"]?(?:\s+#.*)?$", stripped):
                in_block = True
                block_indent = indent
                continue
        else:
            if indent <= block_indent:
                in_block = False
            else:
                m = re.match(r"^model\s*:\s*(.*?)\s*$", stripped)
                if m:
                    val = re.sub(r"\s+#.*$", "", m.group(1)).strip().strip("'\"")
                    if val:
                        return val
    # Inline key-value form: agent-default-model: google/gemini-4-neon
    for ln in lines:
        m = re.match(r"^\s*agent-default-model\s*:\s*(.*?)\s*$", ln)
        if m:
            val = re.sub(r"\s+#.*$", "", m.group(1)).strip().strip("'\"")
            if val:
                return val
    return None


def _dsh_family(model_str):
    low = model_str.lower()
    for fam in ("gemini", "deepseek", "claude", "glm", "qwen", "llama", "codex", "gpt", "openai"):
        if fam in low:
            return "dsh-" + fam
    tail = low.rsplit("/", 1)[-1]
    m = re.match(r"^([a-z0-9]+)", tail)
    if m:
        cand = ("dsh-" + m.group(1))[:32]
        if BUILDER_RE.match(cand):
            return cand
    return "dsh"


def detect_builder():
    """Auto-detect builder harness from environment metadata (P1753).
    Most-specific markers first so nested shells never inherit an outer Claude/DSH id."""
    if (os.environ.get("CODEX_THREAD_ID") or "").strip() or (os.environ.get("CODEX_SANDBOX") or "").strip():
        return "codex"
    dsh_sess = (os.environ.get("DSH_SESSION_ID") or "").strip()
    dsh_prof = (os.environ.get("DSH_PROFILE") or "").strip()
    if dsh_sess or dsh_prof:
        if dsh_prof and "/" not in dsh_prof and "\\" not in dsh_prof and dsh_prof not in (".", ".."):
            patch = os.path.join(os.path.expanduser("~"), ".dsh", "profiles", dsh_prof, "cordis.patch.yml")
            model = _dsh_model_from_patch(patch)
            if model:
                return _dsh_family(model)
        return "dsh"
    if _session():
        return "claude"
    return "unknown"


def _safe_id(s):
    return re.sub(r"[^A-Za-z0-9_-]", "", str(s))[:80] or "none"


def _append_line(path, line):
    with open(path, "a+") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            _end_line(f)
            f.write(line + "\n")
            f.flush()
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


def _load_snapshot(path):
    with open(path) as f:
        return json.load(f)


def _snapshot_common(snap_path):
    """The common git dir a snapshot lives under (<common>/.review-snapshots/<id>.json): the one of
    its own repos whose store holds it, so neither an aliased path nor a store directory that is
    itself a link moves the tally outside the git dir."""
    here = os.path.realpath(os.path.dirname(os.path.abspath(snap_path)))
    try:
        for rf in (_load_snapshot(snap_path).get("groups") or {}):
            c = os.path.dirname(rf)
            if os.path.realpath(os.path.join(c, SNAPSHOT_DIR)) == here:
                return c
    except Exception:
        pass
    return os.path.dirname(os.path.dirname(os.path.realpath(snap_path)))


def _snap_keys(body):
    return {rel for m in (body.get("groups") or {}).values() for rel in m}


def _snap_tops(body):
    return {k.split("::", 1)[0] for k in _snap_keys(body)}


def _tally_file(common):
    return os.path.join(common, TALLY_NAME)


def _read_tally_records(f):
    f.seek(0)
    out = []
    for line in f:
        try:
            rec = json.loads(line)
        except Exception:
            continue
        if isinstance(rec, dict) and rec.get("snapshot"):
            out.append(rec)
    return out


def _latest_by_snapshot(records):
    """snapshot id -> the record that closes it. A `waiver` record is a note that the founder
    waived a round already tallied as reviewed; it never replaces that round's record."""
    out = {}
    for rec in records:
        if rec.get("status") != "waiver":
            out[rec["snapshot"]] = rec
    return out


def _tally_records(common):
    try:
        with open(_tally_file(common)) as f:
            fcntl.flock(f, fcntl.LOCK_SH)  # a long record is several writes; never read half of one
            try:
                return _read_tally_records(f)
            finally:
                fcntl.flock(f, fcntl.LOCK_UN)
    except FileNotFoundError:
        return []


def _tallies(common):
    """snapshot id -> the record that closes it (see _latest_by_snapshot)."""
    return _latest_by_snapshot(_tally_records(common))


def _run_hashes(rec):
    return {a.get("hash") for a in (rec or {}).get("attempts") or [] if a.get("hash")}


def _sev_rank(s):
    return SEVERITIES.index(s) if s in SEVERITIES else -1


def _amend_refusal(prior, rec, builder_explicit=False, tier_explicit=False):
    """None when `rec` may amend the reviewed round `prior`: a retry the founder asked for, or a
    result that landed after the tally. The amend only adds. Each outcome stays as recorded or moves
    to `ok`; every recorded defect stays with its state, severity and raisers, and only a reviewer
    that moved to `ok` may join its raisers; kind, --after, builder and tier stay. Recorded attempt
    rows are carried into `rec` by the caller (`_carry_attempts`), so a retry that overwrote its
    failed output file loses nothing. Something must be added: a run or an outcome moved to `ok`."""
    why = ("already has a reviewed tally; a round is recorded once. To add a retry's or a late "
           "reviewer's result, re-tally with every outcome and defect it recorded plus the new ones")
    if rec.get("kind") != prior.get("kind") or rec.get("after") != prior.get("after"):
        return why + " (the kind and --after must stay the same)"
    if builder_explicit:
        prior_builder = prior.get("builder") or "unknown"
        if rec.get("builder") != prior_builder:
            return why + f" (--builder {rec.get('builder')!r} disagrees with recorded builder {prior_builder!r})"
    if tier_explicit and rec.get("tier") != prior.get("tier"):
        return why + f" (--tier {rec.get('tier')!r} disagrees with recorded tier {prior.get('tier')!r})"
    was, now = prior.get("reviewers") or {}, rec.get("reviewers") or {}
    added = (rec.get("attempts") or [])[len(prior.get("attempts") or []):]  # rows this amend adds
    kind = lambda v: (v or "").split(" ", 1)[0]
    moved = set()
    for slot, o in was.items():
        n = now.get(slot)
        if n == "ok" and o != "ok":
            if slot == "opus" and o.split(" ", 1)[0] not in ("failed", "missing"):
                return why + f" (Opus was {o!r}; it may become ok only after a failed or missing run)"
            moved.add(slot)
        elif kind(o) == "missing" and kind(n) == "failed":
            if not any(r.get("slot") == slot and not r.get("ok") for r in added):
                return why + f" ({slot} was {o!r}; it may become failed only with the failed run)"
        elif n != o and (o == "ok" or kind(n) != kind(o)):
            return why + f" ({slot} was {o!r}; it may only stay, reworded, or become ok)"
    new_defects = {(d.get("summary"), d.get("file"), d.get("line")): d for d in rec.get("defects") or []}
    for d in prior.get("defects") or []:
        nd = new_defects.get((d.get("summary"), d.get("file"), d.get("line")))
        joined = set((nd or {}).get("raised_by") or {}) - set(d.get("raised_by") or {})
        if (nd is None or nd.get("state") != d.get("state")
                or (nd.get("severity") != d.get("severity")
                    and not (joined & moved and _sev_rank(nd.get("severity")) > _sev_rank(d.get("severity"))
                             and _sev_rank(nd.get("severity")) <= max(_sev_rank(nd["raised_by"].get(s)) for s in joined & moved)))
                or any(nd.get("raised_by", {}).get(k) != v for k, v in (d.get("raised_by") or {}).items())):
            return why + " (a recorded defect is missing or changed)"
        if joined - moved:
            return why + " (only a reviewer that became ok may join a recorded defect)"
    for key, nd in new_defects.items():
        if not any((d.get("summary"), d.get("file"), d.get("line")) == key for d in prior.get("defects") or []):
            if set(nd.get("raised_by") or {}) - moved:
                return why + " (a new defect may only come from a reviewer that became ok)"
    if not (len(rec.get("attempts") or []) > len(prior.get("attempts") or []) or moved):
        return why + " (it adds nothing)"
    return None


def _carry_attempts(prior, attempts):
    """The prior round's attempt rows followed by the new ones it does not already hold."""
    old = list((prior or {}).get("attempts") or [])
    have = {a.get("hash") for a in old if a.get("hash")}
    out = old
    for i, a in enumerate(attempts):
        if not a.get("hash") and a.get("slot") != "opus":
            # A fallback's failed first try has no file of its own: it is new only with its file.
            nxt = attempts[i + 1] if i + 1 < len(attempts) else {}
            if nxt.get("hash") not in have:
                out.append(a)
        elif a.get("hash"):
            if a["hash"] not in have:
                out.append(a)
        elif a.get("slot") == "opus":
            # Opus has no file: its row is new only when its outcome differs from the last Opus row
            # (failed then ok, or a failure with another reason). A row recorded before outcomes were
            # kept takes the record's Opus outcome.
            last = next((o for o in reversed(out) if o.get("slot") == "opus"), None)
            last_outcome = (last.get("outcome", ((prior or {}).get("reviewers") or {}).get("opus"))
                            if last else None)
            if last is None or last.get("ok") != a.get("ok") or last_outcome != a.get("outcome"):
                out.append(a)
    return out


def _carry_content(prior, defects):
    """A recorded defect keeps the content stored when it was first tallied; its file may since be fixed."""
    held = {(d.get("summary"), d.get("file"), d.get("line")): d for d in (prior or {}).get("defects") or []}
    out = []
    for d in defects or []:
        p = held.get((d.get("summary"), d.get("file"), d.get("line")))
        if p is not None and p.get("content") and not d.get("content"):
            d = dict(d, content=p["content"], content_missing=None)
        out.append(d)
    return out


def _transition_refusal(prior, status, rec=None, builder_explicit=False, tier_explicit=False):
    """None when a `status` record may close a snapshot whose current record is `prior`.
    A reviewed round is recorded once, except that a reviewed re-tally may amend it
    (`_amend_refusal`; checked once the record is built, under the lock). A reviewed tally may
    supersede an abandoned or waived one (the review did run after all); nothing else replaces
    anything."""
    if prior is None:
        return None
    if prior.get("status") == "reviewed":
        if status == "reviewed":
            return None if rec is None else _amend_refusal(
                prior, rec, builder_explicit=builder_explicit, tier_explicit=tier_explicit)
        return "already has a reviewed tally; a round is recorded once"
    if status == "reviewed":
        return None
    return f"is already closed as {prior.get('status')}"

def _end_line(f):
    """Before an append under the lock: close a torn last line, so the new record starts its own."""
    size = os.fstat(f.fileno()).st_size
    if size and os.pread(f.fileno(), 1, size - 1) != b"\n":
        f.seek(0, os.SEEK_END)
        f.write("\n")


def _append_tally(common, rec, builder_explicit=False, tier_explicit=False):
    """Append one tally record. The state check and the append happen under ONE exclusive lock,
    so the Stop hook's waiver and a concurrent `tally` can never both close a round. Returns the
    refusal reason, or None when written."""
    with open(_tally_file(common), "a+") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            records = _read_tally_records(f)
            prior = _latest_by_snapshot(records).get(rec["snapshot"])
            if rec.get("status") != "waiver":
                if prior is not None and prior.get("status") == "reviewed" and rec.get("status") == "reviewed":
                    rec = dict(rec, attempts=_carry_attempts(prior, rec.get("attempts")),
                               defects=_carry_content(prior, rec.get("defects")))
                    if (prior.get("prompt") or {}).get("bytes") is not None:
                        rec["prompt"] = prior["prompt"]  # the prompt as sent; its file may be gone or reused since
                    if not builder_explicit:
                        if "builder" in prior:
                            rec["builder"] = prior["builder"]
                        else:
                            rec.pop("builder", None)
                    if not tier_explicit and "tier" in prior:
                        rec["tier"] = prior["tier"]
                why = _transition_refusal(
                    prior, rec.get("status"), rec,
                    builder_explicit=builder_explicit, tier_explicit=tier_explicit)
                if why:
                    return why
            _end_line(f)
            f.seek(0, os.SEEK_END)
            f.write(json.dumps(rec, separators=(",", ":")) + "\n")
            f.flush()
            os.fsync(f.fileno())
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)
    return None


def _session_snapshots(common, session, keys):
    """Snapshot paths this session took that overlap `keys`, from the session index under `common`.
    A snapshot covering several repos is indexed under each, and lives in the first one's store."""
    if not session:
        return []
    idx = os.path.join(common, SNAPSHOT_DIR, SESSIONS_SUBDIR, _safe_id(session) + ".txt")
    try:
        with open(idx) as f:  # strict on purpose: enforcement fails closed on a corrupt index (P1734)
            paths = list(dict.fromkeys(l.strip() for l in f if l.strip()))
    except FileNotFoundError:
        return []
    out = []
    for p in paths:
        try:
            body = _load_snapshot(p)
        except Exception:
            continue  # a pruned or unreadable snapshot can never be tallied; never block on it
        if body.get("session") == session and (keys is None or _snap_keys(body) & set(keys)):
            out.append(p)
    return out


def session_untallied(common, session, keys):
    """Snapshot paths this session took, overlapping `keys`, that have no tally record at all."""
    cache, out = {}, []
    for p in _session_snapshots(common, session, keys):
        store = _snapshot_common(p)
        if store not in cache:
            cache[store] = _tallies(store)
        if os.path.basename(p) not in cache[store]:
            out.append(p)
    return out


def _untallied_refusal(cmd, paths):
    return (f"review_receipt: REFUSED ({cmd}) — this session's snapshot(s) of these files have no tally: "
            + ", ".join(paths) + ". Record each round with `review_receipt.py tally --snapshot <path> ...` "
            "(no reviewer re-run needed; failed, missing and skipped outcomes are valid), or close a "
            "snapshot taken by mistake with `tally --abandoned <path> --reason <text>`. Subagents share "
            "this session's id, so a snapshot one of them took counts as this session's (P1734).")


def _file_hash16(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()[:16]


def snapshot_store_check(snap_path, body):
    """(commons, refusal) — the common git dirs whose files the snapshot holds, and a refusal when
    the snapshot file does not sit in one of their snapshot stores. Every tally check reads the
    store the snapshot sits in, so a copy elsewhere would dodge them all."""
    commons = list(dict.fromkeys(os.path.dirname(rf) for rf in (body.get("groups") or {})))
    if os.path.islink(snap_path):
        return commons, f"snapshot {snap_path} is a link; pass the path `snapshot` printed (P1734)."
    here = os.path.realpath(os.path.dirname(os.path.abspath(snap_path)))
    if commons and not any(os.path.realpath(os.path.join(c, SNAPSHOT_DIR)) == here for c in commons):
        return commons, (f"snapshot {snap_path} is not in the snapshot store of the repo its files "
                         "belong to; pass the path `snapshot` printed (P1734).")
    try:
        named = _file_hash16(snap_path) + ".json" == os.path.basename(snap_path)
    except OSError:
        named = False
    if not named:
        return commons, (f"snapshot {snap_path} is not named by its content (a copy or an edit); "
                         "pass the path `snapshot` printed (P1734).")
    return commons, None


def open_rounds_for(body, session):
    """This session's untallied snapshots overlapping the snapshot body's files, in every repo."""
    out = []
    for rf, m in (body.get("groups") or {}).items():
        for p in session_untallied(os.path.dirname(rf), session, set(m)):
            if p not in out:
                out.append(p)
    return out


def _hash_homes(common, hashes):
    """hash -> the snapshot whose reviewed tally recorded it."""
    homes = {}
    for rec in _tally_records(common):
        if rec.get("status") == "reviewed":
            for a in rec.get("attempts") or []:
                if a.get("hash") in hashes:
                    homes[a["hash"]] = rec["snapshot"]
    return homes


def tally_backs(common, snap_path, evidence_paths):
    """None when the snapshot's tally backs a receipt or stamp from these (valid) evidence files,
    else the refusal reason. A snapshot with no tally is the untallied check's business."""
    base = os.path.basename(snap_path)
    rec = _tallies(common).get(base)
    if rec is None:
        return None
    status = rec.get("status")
    if status != "reviewed":
        return (f"snapshot {base} was tallied as {status}, so it backs no receipt or stamp. If a review "
                f"of it did run, record it with `review_receipt.py tally --snapshot {snap_path} ...` (a "
                f"reviewed tally supersedes the {status} record); otherwise take a new snapshot (P1734).")
    known = {a.get("hash") for a in rec.get("attempts") or [] if a.get("hash")}
    hashes = {e: _file_hash16(e) for e in evidence_paths}
    stray = [e for e in evidence_paths if hashes[e] not in known]
    if stray:
        homes = _hash_homes(common, {hashes[e] for e in stray})
        named = [e + (f" (recorded in {homes[hashes[e]]}'s tally: pass it with that --snapshot)"
                      if hashes[e] in homes else " (in no tally)") for e in stray]
        return (f"evidence not recorded in the tally for {base}: " + ", ".join(named)
                + ". Pass only the outputs of the round this snapshot names (P1734).")
    return None


def _valid_evidence(path, not_before):
    try:
        if os.path.getsize(path) == 0 or os.path.getmtime(path) < not_before:
            return False
        with open(path, errors="replace") as f:
            first = f.readline()
    except Exception:
        return False
    return bool(EVIDENCE_RE.match(first.rstrip("\n")))


def _vendor(path):
    """Vendor of a valid evidence file, read from the FIRST field of the first line only
    (a vendor= string later in the line, e.g. inside requested=, never counts)."""
    try:
        with open(path, errors="replace") as f:
            first = f.readline()
    except Exception:
        return None
    m = VENDOR_RE.match(first.rstrip("\n"))
    return m.group(1) if m else None


def cmd_write(argv):
    snap, evidence, i = None, [], 0
    while i < len(argv):
        if argv[i] == "--snapshot" and i + 1 < len(argv):
            snap = argv[i + 1]; i += 2
        elif argv[i] == "--evidence":
            i += 1
            while i < len(argv) and not argv[i].startswith("--"):
                evidence.append(argv[i]); i += 1
        else:
            print(f"review_receipt: unknown argument {argv[i]}", file=sys.stderr)
            return 2
    if not snap:
        print("usage: review_receipt.py write --snapshot PATH --evidence FILE...  "
              "(take the snapshot BEFORE the review: review_receipt.py snapshot -- FILE...)", file=sys.stderr)
        return 2
    try:
        with open(snap) as f:
            body = json.load(f)
        snap_mtime = os.path.getmtime(snap)
    except Exception:
        print(f"review_receipt: REFUSED — cannot read snapshot {snap}", file=sys.stderr)
        return 1
    good = [e for e in evidence if _valid_evidence(e, snap_mtime)]
    if not good:
        print("review_receipt: REFUSED — no evidence file is a successful ask-model run written after "
              "the snapshot. Run the external reviewer on the snapshotted files, then pass its output.",
              file=sys.stderr)
        return 1
    vendors = {v for v in (_vendor(e) for e in good) if v}
    if not vendors & FLOOR_VENDORS:
        print("review_receipt: REFUSED — at least one valid evidence run must come from gemini or codex "
              "(valid vendors seen: " + (", ".join(sorted(vendors)) or "none") + "). "
              "openrouter and local runs count only alongside one.", file=sys.stderr)
        return 1
    changed, total = [], 0
    for _rf, m in body.get("groups", {}).items():
        for rel, (path, h) in m.items():
            total += 1
            if fingerprint(path) != h:
                changed.append(path)
    if changed:
        print("review_receipt: REFUSED — changed since the reviewers saw them (unreviewed code): "
              + ", ".join(changed) + ". Re-snapshot and re-review.", file=sys.stderr)
        return 1
    if total == 0:
        print("review_receipt: REFUSED — the snapshot holds no files", file=sys.stderr)
        return 1
    # P1734: checked last, so every older refusal above still fires for its own reason.
    _commons, misplaced = snapshot_store_check(snap, body)
    if misplaced:
        print("review_receipt: REFUSED — " + misplaced, file=sys.stderr)
        return 1
    common = _snapshot_common(snap)
    open_rounds = open_rounds_for(body, _session())
    if open_rounds:
        print(_untallied_refusal("write", open_rounds), file=sys.stderr)
        return 1
    if body.get("session") and os.path.basename(snap) not in _tallies(common):
        # The snapshot says who took it; unsetting or changing the caller's session id is not a
        # way past its tally.
        if body["session"] != _session():
            print(f"review_receipt: REFUSED (write) — {snap} was taken by session {body['session']}, and its rounds "
                  "have no tally. Tally it from that session (a resumed session keeps the old id only if "
                  "CLAUDE_CODE_SESSION_ID is set to it), or take a new snapshot and review it (P1734).",
                  file=sys.stderr)
        else:
            print(_untallied_refusal("write", [snap]), file=sys.stderr)
        return 1
    why = tally_backs(common, snap, good)
    if why:
        print("review_receipt: REFUSED — " + why, file=sys.stderr)
        return 1
    extra = {}
    if body.get("rule") == RULE:
        # P1766, checked last. Unlike `snapshot`, this fails closed: no readable state, no receipt.
        rec = _tallies(common).get(os.path.basename(snap)) or {}
        try:
            rounds = _job_rounds(body["groups"])
            v = _verdict(rounds, _code_keys(body["groups"]))
        except Exception as e:
            print(f"review_receipt: REFUSED — review job state unreadable ({type(e).__name__}: {e})", file=sys.stderr)
            return 1
        if rec.get("kind") != "finish":
            why = "its tally is not a reviewed finish round"
        elif any(r["tns"] > body["tns"] and r["shares"] for r in rounds):
            why = "this job has a newer round; pass that one"
        elif all(os.path.basename(snap) in _receipted(rf) for rf in body["groups"]):
            if not v["open"] and not unreviewed([p for m in body["groups"].values() for p, _h in m.values()]):
                print("review_receipt: already recorded; nothing to add")
                return 0
            why = "a bug was found after it was recorded; take a new snapshot" + (" (" + v["why"] + ")" if v["open"] else "")
        elif not any(r["name"] == os.path.basename(snap) and not r["done"] for r in rounds):
            why = "the founder waived this round, or it is too old; take a new snapshot"
        else:
            why = None if v["verdict"] == "FINISH" else f"{v['verdict']}: {v['why']}"
        if why:
            print("review_receipt: REFUSED — " + why + " (P1766)", file=sys.stderr)
            return 1
        extra = {"rule": RULE, "codex": any(r["codex"] for r in [r for r in rounds if not r["incomplete"] and not r["done"]][-2:]) or "codex" in vendors}
    ev_hashes = []
    for e in good:
        with open(e, "rb") as f:
            ev_hashes.append(hashlib.sha256(f.read()).hexdigest()[:16])
    for rf, m in body["groups"].items():
        _append(rf, {"ts": _now(), "files": {rel: v[1] for rel, v in m.items()},
                     "snapshot": os.path.basename(snap), "evidence": ev_hashes,
                     "vendors": sorted(vendors), **extra})
    print(f"review_receipt: recorded {total} file(s); evidence: {len(good)} of {len(evidence)} valid")
    return 0


def waive(files, reason):
    """Record the founder's explicit waiver for these files' current content."""
    groups = _group(files)
    for rf, m in groups.items():
        _append(rf, {"ts": _now(), "tns": time.time_ns(), "files": {rel: v[1] for rel, v in m.items()},
                     "waived": reason[:200]})
    return sum(len(m) for m in groups.values())


def cmd_waive(argv):
    if "--reason" not in argv or "--" not in argv:
        print("usage: review_receipt.py waive --reason TEXT -- FILE...", file=sys.stderr)
        return 2
    r, dd = argv.index("--reason"), argv.index("--")
    if r + 1 >= len(argv) or r + 1 == dd or r > dd:
        print("usage: review_receipt.py waive --reason TEXT -- FILE...", file=sys.stderr)
        return 2
    reason = argv[r + 1]
    files = argv[dd + 1:]
    # P1734: the CLI refuses while this session has an untallied round of these files. The Stop
    # hook calls waive() and tally_waived() directly, so the founder's own words never refuse.
    keys_by_common = {}
    for p in files:
        loc = locate(p)
        if loc:
            keys_by_common.setdefault(os.path.dirname(loc[0]), set()).add(loc[1])
    open_rounds = []
    for c, ks in keys_by_common.items():
        open_rounds += [p for p in session_untallied(c, _session(), ks) if p not in open_rounds]
    if open_rounds:
        print(_untallied_refusal("waive", open_rounds), file=sys.stderr)
        return 1
    lacking = unreviewed(files, borrow=False)
    n = waive(files, reason)
    try:
        tally_waived(files, reason, _session(), waived=lacking)
    except Exception as e:
        print(f"review_receipt: WARNING — the waiver is recorded, but its tally note failed ({e})", file=sys.stderr)
    print(f"review_receipt: waived {n} file(s)")
    return 0 if n else 1


def cmd_check(files):
    if not files:
        print("usage: review_receipt.py check FILE...", file=sys.stderr)
        return 2
    missing = unreviewed(files)
    for p in missing:
        print(f"not reviewed as-is: {p}")
    return 1 if missing else 0


# ---- P1734: the tally command -----------------------------------------------------------------

def founder_waived(files, session, deadline=None):
    # The subset of `files` whose current content a founder waiver of THIS session covers: a
    # snapshot this session took holds the file with exactly this content, and that snapshot's
    # tally is `waived` (only the Stop hook's founder path writes that status). Writes nothing, so
    # another session's gate never sees it. Read-only; never raises. At `deadline`
    # (time.monotonic()) it stops and returns what it found: an unmatched file stays blocked.
    session = (str(session).strip() if session else "") or None
    if not session or not files:
        return []
    late = lambda: deadline is not None and time.monotonic() > deadline  # noqa: E731
    try:
        by_common = {}
        for p in files:
            if late():
                return []
            try:
                loc = locate(p)
            except Exception:
                continue  # cannot be located: stays blocked
            if loc:
                by_common.setdefault(os.path.dirname(loc[0]), {}).setdefault(loc[1], []).append(p)
        out, fp, ledgers = [], {}, {}
        for common, k2p in by_common.items():
            try:
                snaps = list(_session_snapshots(common, session, set(k2p)))
            except Exception:
                continue  # this repo's waivers cannot be read: its files stay blocked
            for snap in snaps:
                if late():
                    return out
                try:
                    store = _snapshot_common(snap)
                    if store not in ledgers:
                        ledgers[store] = _tallies(store)
                    rec = ledgers[store].get(os.path.basename(snap))
                    if not rec or rec.get("status") != "waived":
                        continue
                    body = _load_snapshot(snap)
                    # Each match below is checked on its own, so a walk cut short by a malformed
                    # entry keeps the matches it made before it.
                    for m in (body.get("groups") or {}).values():
                        for key, v in m.items():
                            for p in k2p.get(key, []):
                                if p in out:
                                    continue
                                if p not in fp:
                                    if late():
                                        return out
                                    try:
                                        fp[p] = fingerprint(p)
                                    except Exception:
                                        fp[p] = None  # unreadable: never matched, so it stays blocked
                                if fp[p] is not None and fp[p] == v[1]:
                                    out.append(p)
                except Exception:
                    continue
        return out
    except Exception:
        return []


def tally_waived(files, reason, session, waived=None, deadline=None, every=None, closed=None):
    """Founder waiver, for each snapshot this session took that overlaps `files`: an untallied one
    gets a `waived` record; one tallied as reviewed gets one `waiver` note per founder message, but
    only when it holds a file actually waived now (`waived`, default `files`), so a clean round is
    never counted as waived; an abandoned or waived one is left alone. Each store is read and
    written under ONE exclusive lock, and the work stops at `deadline` (time.monotonic()), so a long
    session or a large tally file cannot run the Stop hook past its timeout. Never refuses;
    returns how many records it wrote.
    `every` (paths): in their repos and the repos of `files`, every untallied round this session took is
    closed, whatever files it holds; the Stop hook passes it when its edit scan was incomplete.
    `closed` (a list): receives the paths held by each snapshot this call recorded as waived."""
    session = (str(session).strip() if session else "") or None
    if not session:
        return 0
    # locate() starts at a path's parent; a directory in `every` is searched from itself.
    every = [os.path.join(p, "_") if os.path.isdir(p) else p for p in (every or [])]
    def keys_of(paths):
        out = {}
        for p in paths:
            loc = locate(p)
            if loc:
                out.setdefault(os.path.dirname(loc[0]), set()).add(loc[1])
        return out
    keys_by_common = keys_of(list(files) + every)
    target = files if waived is None else waived
    waived_keys = set().union(*keys_of(target).values()) if target else set()
    by_store, held = {}, {}
    for common, keys in keys_by_common.items():
        for snap in _session_snapshots(common, session, None if every else keys):
            store, base = _snapshot_common(snap), os.path.basename(snap)
            if base not in by_store.setdefault(store, {}):
                try:
                    body = _load_snapshot(snap)
                    skeys = _snap_keys(body)
                    files_held = [v[0] for m in (body.get("groups") or {}).values() for v in m.values()]
                except Exception:
                    continue
                by_store[store][base] = skeys
                held[(store, base)] = files_held
    reason = (reason or "")[:200]
    n = 0
    for store, snaps in by_store.items():
        if deadline is not None and time.monotonic() > deadline:
            raise TimeoutError(f"the deadline passed before every tally store was written; {n} record(s) written")
        with open(_tally_file(store), "a+") as f:
            while True:
                try:
                    fcntl.flock(f, fcntl.LOCK_EX | (fcntl.LOCK_NB if deadline is not None else 0))
                    break
                except BlockingIOError:
                    if time.monotonic() > deadline:
                        # Another writer holds the tally; never run the hook past its timeout, and
                        # never lose the record silently: the caller prints how to close the round.
                        raise TimeoutError(f"the tally file was locked; {n} record(s) written before the deadline")
                    time.sleep(0.05)
            try:
                records = _read_tally_records(f)
                latest = _latest_by_snapshot(records)
                noted = {r["snapshot"] for r in records if r.get("status") == "waiver" and r.get("reason") == reason}
                out = []
                for base, skeys in snaps.items():
                    prior = latest.get(base)
                    if prior is None:
                        status = "waived"
                        if closed is not None:
                            closed.extend(held.get((store, base)) or [])
                    elif prior.get("status") == "reviewed" and base not in noted and skeys & waived_keys:
                        status = "waiver"
                    else:
                        continue
                    out.append(json.dumps({"v": 1, "ts": _now(), "snapshot": base, "session": session,
                                           "status": status, "reason": reason}, separators=(",", ":")) + "\n")
                if out:
                    _end_line(f)
                    f.seek(0, os.SEEK_END)
                    f.write("".join(out))
                    f.flush()
                    os.fsync(f.fileno())
                    n += len(out)
            finally:
                fcntl.flock(f, fcntl.LOCK_UN)
    return n


def _parse_header(path):
    """(fields dict, first line) of an ask-model output, or (None, None) when it has no header."""
    try:
        with open(path, errors="replace") as f:
            first = f.readline().rstrip("\n")
    except Exception:
        return None, None
    if not first.startswith("ASK-MODEL: "):
        return None, None
    return dict(HEADER_FIELD_RE.findall(first)), first


def _attempt_rows(path, ok):
    """Attempt rows for one output file: a failed row for a default-model fallback's failed model
    (fallback_from=, no file of its own), then the row for the file itself."""
    fields, _ = _parse_header(path)
    vendor = fields.get("vendor")
    slot = VENDOR_SLOT.get(vendor)
    tok = fields.get("reasoning_tokens")
    served = fields.get("served")
    row = {"slot": slot, "vendor": vendor, "requested": fields.get("requested"),
           # A Codex header names no served model; assume the requested one served only a run that succeeded.
           "served": served if served and served != "none" else (fields.get("requested") if vendor == "codex" and ok else None),
           "served_assumed": vendor == "codex" and ok and not (served and served != "none"), "effort": fields.get("effort"),
           "reasoning_tokens": int(tok) if tok and tok.isdigit() else None,
           "exit": int(fields["exit"]) if fields.get("exit", "").isdigit() else None,
           "verified": fields.get("verified"), "ok": ok, "file": os.path.abspath(path),
           "hash": _file_hash16(path), "fallback_from": fields.get("fallback_from")}
    rows = []
    if row["fallback_from"]:
        rows.append({"slot": slot, "vendor": vendor, "requested": row["fallback_from"], "served": None,
                     "served_assumed": False, "effort": row["effort"], "reasoning_tokens": None,
                     "exit": None, "verified": "failed", "ok": False, "file": None, "hash": None,
                     "fallback_from": None})
    rows.append(row)
    return rows


def _parse_tally_args(argv):
    multi = {"--reviewer", "--evidence", "--failed-run"}
    single = {"--snapshot", "--kind", "--after", "--prompt-file", "--defects", "--abandoned",
              "--reason", "--last", "--builder", "--tier"}
    flags = {"--no-defects", "--show"}
    known = multi | single | flags
    opts, i = {k: [] for k in multi}, 0
    # A value may itself start with "--" (a reason quoting a flag); only a known option ends one.
    while i < len(argv):
        a = argv[i]
        if a in multi:
            i += 1
            n0 = i
            while i < len(argv) and argv[i] not in known:
                opts[a].append(argv[i]); i += 1
            if i == n0:
                raise ValueError(f"{a} needs a value")
        elif a in single:
            if i + 1 >= len(argv) or argv[i + 1] in known:
                raise ValueError(f"{a} needs a value")
            opts[a] = argv[i + 1]; i += 2
        elif a in flags:
            opts[a] = True; i += 1
        else:
            raise ValueError(f"unknown argument {a}")
    last = opts.get("--last")
    if last is not None and (not last.isdigit() or int(last) < 1):
        raise ValueError("--last needs a whole number of records, 1 or more")
    builder = opts.get("--builder")
    if builder is not None and not BUILDER_RE.match(builder):
        raise ValueError(f"invalid --builder {builder!r} (must match ^[a-z0-9][a-z0-9_-]{{0,31}}$)")
    tier = opts.get("--tier")
    if tier is not None and tier not in ("1", "2", "3"):
        raise ValueError(f"invalid --tier {tier!r} (must be 1, 2 or 3)")
    return opts


def _refuse(msg):
    print("review_receipt: REFUSED (tally) — " + msg, file=sys.stderr)
    return 1


def _model_name(model_id):
    """'deepseek/deepseek-v4.1-flash-1214' -> 'DeepSeek V4.1 Flash' (vendor prefix, ':variant' tag and
    date suffix, MMDD or YYYYMMDD, dropped; the record keeps the exact id)."""
    base = model_id.rsplit("/", 1)[-1].split(":", 1)[0]
    words = re.sub(r"-(20\d\d)?(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$", "", base).split("-")
    return " ".join(MODEL_BRANDS.get(w.lower(), w[:1].upper() + w[1:]) for w in words if w)


def _slot_label(rec, slot):
    """The name people read. An ok OpenRouter run is named by the model that served it
    (each one, if several did)."""
    if slot == "glm" and rec["reviewers"][slot] == "ok":
        served = [a["served"] for a in rec.get("attempts") or []
                  if a.get("slot") == slot and a.get("ok") and a.get("served")]
        names = list(dict.fromkeys(n for n in map(_model_name, served) if n))
        if names:
            return " + ".join(names)
    return SLOT_LABEL[slot]


def _reviewers_line(rec):
    parts, received, spawned = [], 0, 0
    for s in SLOTS:
        out = rec["reviewers"][s]
        if out == "ok":
            mine = [d for d in rec["defects"] if s in d["raised_by"]]
            v = sum(d["state"] == "verified" for d in mine)
            u = sum(d["state"] == "unverified" for d in mine)
            parts.append(f"{_slot_label(rec, s)} ok ({len(mine)} findings, {v} verified, {u} unverified)")
            received += 1; spawned += 1
        else:
            parts.append(f"{_slot_label(rec, s)} {out}")
            if out.startswith(("failed", "missing")):
                spawned += 1
    return "Reviewers: " + " · ".join(parts) + f" · {received} of {spawned} received"


def _store_content(common, body, defects):
    """Keep each defect file's content as the reviewers saw it, keyed by its snapshot hash."""
    by_rel, ambiguous = {}, set()
    for m in (body.get("groups") or {}).values():
        for key, (path, h) in m.items():
            rel = key.split("::", 1)[1]
            if rel in by_rel and by_rel[rel][1] != h:
                ambiguous.add(rel)
            by_rel[rel] = (path, h)
            by_rel[path] = (path, h)
    store = os.path.join(common, CONTENT_DIR)
    for d in defects:
        d["content"], d["content_missing"] = None, None
        if os.path.normpath(d["file"]) in ambiguous:
            d["content_missing"] = "ambiguous: the snapshot holds that path in several worktrees"
            continue
        hit = by_rel.get(os.path.normpath(d["file"])) or by_rel.get(os.path.abspath(d["file"]))
        if not hit:
            d["content_missing"] = "not in the snapshot"
            continue
        path, h = hit
        if h in (DELETED, None):
            d["content_missing"] = "deleted"
            continue
        if str(h).startswith("link:"):
            d["content_missing"] = "link"
            continue
        if os.path.exists(os.path.join(store, h)):
            d["content"] = h  # stored by an earlier tally of this content; the file may be fixed since
            continue
        if os.path.islink(path):
            d["content_missing"] = "link"  # became a link since the snapshot: never read through it
            continue
        try:
            with open(path, "rb") as src:
                data = src.read()
        except OSError:
            d["content_missing"] = "changed after the snapshot"
            continue
        # Hash the bytes being stored, so a write between a check and a copy cannot slip in.
        if hashlib.sha256(data).hexdigest() != h:
            d["content_missing"] = "changed after the snapshot"
            continue
        os.makedirs(store, exist_ok=True)
        dest = os.path.join(store, h)
        if not os.path.exists(dest):
            tmp = f"{dest}.{os.getpid()}.{os.urandom(4).hex()}.tmp"  # concurrent tallies never share one
            with open(tmp, "wb") as out:
                out.write(data)
            os.replace(tmp, dest)
        d["content"] = h


def _load_defects(path, reviewers, need_why=False):
    try:
        with open(path) as f:
            raw = json.load(f)
    except Exception as e:
        raise ValueError(f"cannot read --defects {path}: {e}")
    if not isinstance(raw, list):
        raise ValueError("--defects must hold a JSON array")
    out = []
    for i, d in enumerate(raw):
        where = f"defect {i + 1}"
        if not isinstance(d, dict):
            raise ValueError(f"{where} is not an object")
        summary, file_, state = d.get("summary"), d.get("file"), d.get("state")
        raised, line = d.get("raised_by"), d.get("line")
        if not isinstance(summary, str) or not summary.strip():
            raise ValueError(f"{where}: summary is required")
        if not isinstance(file_, str) or not file_.strip():
            raise ValueError(f"{where}: file is required")
        if line is not None and (not isinstance(line, int) or isinstance(line, bool) or line < 1):
            raise ValueError(f"{where}: line must be a line number (1 or more) or null")
        if state not in DEFECT_STATES:
            raise ValueError(f"{where}: state must be one of {', '.join(DEFECT_STATES)}")
        if not isinstance(raised, dict) or not raised:
            raise ValueError(f"{where}: raised_by must name at least one reviewer")
        for slot, sev in raised.items():
            if slot not in SLOTS and slot != CRITERIA_PEER:
                raise ValueError(f"{where}: unknown reviewer '{slot}' (one of {', '.join(SLOTS)}, "
                                 f"or {CRITERIA_PEER} for a /finish criteria subagent)")
            if slot != CRITERIA_PEER and reviewers[slot] != "ok" and not reviewers[slot].startswith("failed"):
                raise ValueError(f"{where}: names {slot}, whose outcome is '{reviewers[slot]}', not ok")
            if sev not in SEVERITIES:
                raise ValueError(f"{where}: severity from {slot} must be one of {', '.join(SEVERITIES)}")
        top = max(raised.values(), key=SEVERITIES.index)
        sev = d.get("severity", top)
        # Triage may uphold a lower rating than any reviewer gave, never a higher one.
        if sev not in SEVERITIES or SEVERITIES.index(sev) > SEVERITIES.index(top):
            raise ValueError(f"{where}: severity {sev} must be one of {', '.join(SEVERITIES)} and no higher "
                             f"than a reviewer gave ({top})")
        key = (summary.strip()[:300], file_.strip(), line)
        if any((o["summary"], o["file"], o["line"]) == key for o in out):
            raise ValueError(f"{where}: the same summary, file and line as an earlier defect; merge them")
        why = d.get("why")
        why = why.strip()[:1000] if isinstance(why, str) else ""
        if need_why and top == "HIGH" and len(why) < MIN_TEXT:
            raise ValueError(f"{where}: a reviewer rated it HIGH, so it needs \"why\" ({MIN_TEXT}+ characters): how you "
                             "reproduced it and how a person hits it, what you tried, or the disproof (P1766)")
        out.append({"summary": summary.strip()[:300], "file": file_.strip(), "line": line, "state": state,
                    "severity": sev, "raised_by": dict(raised)})
        if why:
            out[-1]["why"] = why
    return out


def _tally_show(opts):
    snap = opts.get("--snapshot")
    snap = os.path.realpath(snap) if snap else snap
    common = _snapshot_common(snap) if snap else _git(os.getcwd(), "rev-parse", "--path-format=absolute", "--git-common-dir")
    if not common:
        return _refuse("not in a git repo")
    recs = _tally_records(common)
    if snap:
        recs = [r for r in recs if r.get("snapshot") == os.path.basename(os.path.realpath(snap))]
    else:
        recs = recs[-int(opts.get("--last") or 5):]
    for r in recs:
        print(json.dumps(r, indent=2))
        if r.get("status") == "reviewed":
            print(_reviewers_line(r))
    if not recs:
        print("no tally recorded" + (f" for {os.path.basename(snap)}" if snap else ""))
    return 0


def cmd_tally(argv):
    try:
        opts = _parse_tally_args(argv)
    except ValueError as e:
        print(f"review_receipt: tally: {e}", file=sys.stderr)
        return 2
    if opts.get("--show"):
        return _tally_show(opts)
    session = _session()
    if opts.get("--abandoned"):
        snap = opts["--abandoned"]
        if not opts.get("--reason"):
            print("usage: review_receipt.py tally --abandoned SNAPSHOT --reason TEXT", file=sys.stderr)
            return 2
        try:
            body = _load_snapshot(snap)
        except Exception:
            return _refuse(f"cannot read snapshot {snap}")
        _commons, misplaced = snapshot_store_check(snap, body)
        if misplaced:
            return _refuse(misplaced)
        # A caller with no session id (a shell, CI) is not the session that took it either.
        if body.get("session") and body["session"] != session:
            return _refuse(("the snapshot was taken by session " + body["session"] + " and this caller has "
                            "no session id" if not session else "the snapshot was taken by another session")
                           + "; abandon your own rounds only")
        common = _snapshot_common(snap)
        why = _append_tally(common, {"v": 1, "ts": _now(), "snapshot": os.path.basename(snap),
                                     "session": body.get("session"), "status": "abandoned",
                                     "reason": opts["--reason"][:200]})
        if why:
            return _refuse(f"{os.path.basename(snap)} {why}; it cannot be abandoned")
        print(f"review_receipt: tally: {os.path.basename(snap)} closed as abandoned")
        return 0

    snap = opts.get("--snapshot")
    if not snap:
        print("usage: review_receipt.py tally --snapshot PATH --kind finish|spec --prompt-file PATH "
              "--reviewer SLOT=OUTCOME (x4) [--evidence F...] [--failed-run F...] (--defects JSON | --no-defects)",
              file=sys.stderr)
        return 2
    try:
        body = _load_snapshot(snap)
        snap_mtime = os.path.getmtime(snap)
    except Exception:
        return _refuse(f"cannot read snapshot {snap}")
    _commons, misplaced = snapshot_store_check(snap, body)
    if misplaced:
        return _refuse(misplaced)
    common = _snapshot_common(snap)
    if body.get("session") and body["session"] != session:
        return _refuse(("the snapshot was taken by session " + body["session"] + " and this caller has "
                            "no session id" if not session else "the snapshot was taken by another session")
                           + "; tally your own rounds only")
    # An amend of a reviewed round is decided under the lock, once the record is built.
    why = _transition_refusal(_tallies(common).get(os.path.basename(snap)), "reviewed")
    if why:
        return _refuse(f"{os.path.basename(snap)} {why}")
    kind = opts.get("--kind")
    if kind not in ("finish", "spec"):
        return _refuse("--kind must be finish or spec")

    reviewers = {}
    for item in opts["--reviewer"]:
        slot, sep, outcome = item.partition("=")
        slot, outcome = slot.strip().lower(), outcome.strip()
        if not sep or slot not in SLOTS:
            return _refuse(f"--reviewer '{item}': expected SLOT=OUTCOME with SLOT one of {', '.join(SLOTS)}")
        if slot in reviewers:
            return _refuse(f"--reviewer {slot} given twice")
        if not OUTCOME_RE.match(outcome):
            return _refuse(f"--reviewer {slot}='{outcome}': outcome must be ok, failed (<reason>), "
                           "missing (<reason>), skipped (<reason>) or not triggered")
        reviewers[slot] = outcome
    absent = [s for s in SLOTS if s not in reviewers]
    if absent:
        return _refuse("every reviewer needs an outcome; state a skip explicitly. Missing: " + ", ".join(absent))

    prompt = opts.get("--prompt-file")
    if not prompt:
        return _refuse("--prompt-file must name the prompt the reviewers read")
    # A prompt lost since (a cleared scratchpad) must not make an honest tally impossible: the
    # round is recorded with its size unknown, never with another file's size.
    prompt_bytes = os.path.getsize(prompt) if os.path.isfile(prompt) else None
    if prompt_bytes is None:
        print(f"review_receipt: WARNING — prompt file {prompt} is gone; its size is recorded as unknown.",
              file=sys.stderr)

    if bool(opts.get("--defects")) == bool(opts.get("--no-defects")):
        return _refuse("pass exactly one of --defects <json> or --no-defects (zero findings is recorded, never assumed)")

    attempts, ok_slots_with_run = [], set()
    for e in opts["--evidence"]:
        if not _valid_evidence(e, snap_mtime):
            return _refuse(f"--evidence {e} is not a successful ask-model run written after the snapshot "
                           "(pass a failed one with --failed-run)")
        vendor = _vendor(e)
        slot = VENDOR_SLOT.get(vendor)
        if slot is None:
            return _refuse(f"--evidence {e}: unknown vendor '{vendor}'")
        if slot != "extra" and reviewers[slot] != "ok":
            return _refuse(f"--evidence {e} is a successful {vendor} run, but {slot} is '{reviewers[slot]}'")
        attempts.extend(_attempt_rows(e, True))
        ok_slots_with_run.add(slot)
    for e in opts["--failed-run"]:
        try:
            if os.path.getsize(e) == 0 or os.path.getmtime(e) < snap_mtime:
                return _refuse(f"--failed-run {e} is empty or older than the snapshot")
        except OSError:
            return _refuse(f"--failed-run {e} cannot be read")
        fields, first = _parse_header(e)
        if fields is None:
            return _refuse(f"--failed-run {e} has no ASK-MODEL header; record the reviewer's outcome alone instead")
        if EVIDENCE_RE.match(first):
            return _refuse(f"--failed-run {e} is a successful run; pass it with --evidence")
        slot = VENDOR_SLOT.get(VENDOR_RE.match(first).group(1) if VENDOR_RE.match(first) else None)
        if slot is None:
            return _refuse(f"--failed-run {e}: unknown vendor")
        if slot != "extra" and reviewers[slot].startswith(("skipped", "not triggered")):
            return _refuse(f"--failed-run {e} is a {slot} attempt, but {slot} is '{reviewers[slot]}'")
        attempts.extend(_attempt_rows(e, False))
    # Checked after each flag's own checks, which give the more specific reason.
    seen_runs = {}
    for e in opts["--evidence"] + opts["--failed-run"]:
        h = _file_hash16(e)
        if h in seen_runs:
            return _refuse(f"{e} is the same run as {seen_runs[h]}; pass each output once")
        seen_runs[h] = e
    held = _tallies(common).get(os.path.basename(snap))
    if held and held.get("status") == "reviewed":
        # An amend: runs the round recorded are carried under the lock, so their files need not be re-passed.
        ok_slots_with_run |= {a["slot"] for a in held.get("attempts") or [] if a.get("ok") and a.get("hash")}
    for s in ("gemini", "glm", "codex"):
        if reviewers[s] == "ok" and s not in ok_slots_with_run:
            return _refuse(f"{s} is ok but no --evidence output from it was passed")
    if reviewers["opus"] == "ok" or reviewers["opus"].startswith("failed"):
        attempts.append({"slot": "opus", "vendor": None, "requested": "opus", "served": None, "served_assumed": False,
                         "effort": None, "reasoning_tokens": None, "exit": None, "verified": None,
                         "ok": reviewers["opus"] == "ok", "file": None, "hash": None, "fallback_from": None,
                         "outcome": reviewers["opus"]})

    round_kind, after = "first", opts.get("--after")
    if after:
        try:
            prev = _load_snapshot(after)
        except Exception:
            return _refuse(f"cannot read --after snapshot {after}")
        if os.path.basename(after) == os.path.basename(snap):
            return _refuse("--after names this same snapshot")
        _c, misplaced = snapshot_store_check(after, prev)
        if misplaced:
            return _refuse("--after: " + misplaced)
        if not (_snap_tops(prev) & _snap_tops(body)):
            return _refuse("--after names a snapshot from another worktree")
        prior = _tallies(_snapshot_common(after)).get(os.path.basename(after))
        if not prior or prior.get("status") != "reviewed":
            return _refuse("--after names a snapshot with no reviewed tally (an abandoned or waived one does not count)")
        if prior.get("kind") != kind:
            return _refuse(f"--after names a {prior.get('kind')} round; this one is {kind}")
        if prev.get("ts") and body.get("ts") and prev["ts"] > body["ts"]:
            return _refuse("--after names a round taken after this snapshot")
        round_kind = "freshness"

    try:
        defects = _load_defects(opts["--defects"], reviewers, kind == "finish" and body.get("rule") == RULE) if opts.get("--defects") else []
    except ValueError as e:
        return _refuse(str(e))
    _store_content(common, body, defects)

    tops = sorted(_snap_tops(body))
    # The commit the reviewers read, recorded at snapshot time; a pre-P1734 snapshot has none.
    head = body.get("head") or (_git(tops[0], "rev-parse", "HEAD") if tops else None)
    explicit_builder = opts.get("--builder")
    explicit_tier = int(opts["--tier"]) if opts.get("--tier") is not None else None
    rec = {"v": 1, "ts": _now(), "snapshot": os.path.basename(snap), "session": body.get("session") or session,
           "builder": explicit_builder if explicit_builder is not None else detect_builder(),
           "head": head, "worktree": tops[0] if len(tops) == 1 else tops, "kind": kind, "round": round_kind,
           "after": os.path.basename(after) if after else None,
           "prompt": {"path": os.path.abspath(prompt), "bytes": prompt_bytes},
           "status": "reviewed", "reason": None, "reviewers": reviewers, "attempts": attempts, "defects": defects}
    if explicit_tier is not None:
        rec["tier"] = explicit_tier
    if body.get("rule"):
        rec["rule"] = body["rule"]
    why = _append_tally(common, rec, builder_explicit=(explicit_builder is not None),
                        tier_explicit=(explicit_tier is not None))
    if why:
        return _refuse(f"{rec['snapshot']} {why}")
    rec = _tallies(common).get(rec["snapshot"]) or rec  # an amend carries the round's earlier runs
    print(f"review_receipt: tally recorded for {rec['snapshot']} ({kind} {round_kind}, "
          f"{len(rec.get('attempts') or [])} attempt(s), {len(rec.get('defects') or [])} defect(s))")
    print(_reviewers_line(rec))
    if kind == "finish" and body.get("rule") == RULE:
        for d in rec.get("defects") or []:
            if _counts(d, body):
                print(f"HIGH {_defect_id(d)} {d['file']}: {d['summary']}")
        _print_job(body)
    return 0


# ---- P1753: deterministic roster planner (`plan`) ------------------------------------------

def _load_spec_stamp():
    """Lazy import of spec_review_stamp.py so plan --kind spec shares glm-allowed without duplication."""
    global _SPEC_STAMP_MOD
    if _SPEC_STAMP_MOD is None:
        here = os.path.dirname(os.path.abspath(__file__))
        spec = importlib.util.spec_from_file_location(
            "spec_review_stamp", os.path.join(here, "spec_review_stamp.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _SPEC_STAMP_MOD = mod
    return _SPEC_STAMP_MOD


def _norm_rel(rel):
    rel = rel.replace("\\", "/")
    while rel.startswith("./"):
        rel = rel[2:]
    return rel


RLS_TOKEN_RE = re.compile(r"(?:^|[^a-z0-9])rls(?:[^a-z0-9]|$)", re.IGNORECASE)
RLS_CAMEL_RE = re.compile(r"(?<![a-z])RLS(?=[A-Z0-9._-]|$)")
TIER3_BARE_BASENAME_RE = re.compile(
    r"(?<![A-Za-z0-9_.-])(?:"
    + "|".join(re.escape(os.path.basename(p)) for p in sorted(TIER3_EXACT_SCRIPTS))
    + r"|settings\.json)(?![A-Za-z0-9_.-])"
)


def _is_tier3_path(rel):
    rel = _norm_rel(rel)
    if (rel.startswith("supabase/migrations/")
            or rel.startswith("supabase/functions/")
            or rel.startswith(".claude/hooks/")
            or rel == ".claude/settings.json"
            or rel in TIER3_EXACT_SCRIPTS):
        return True
    if rel.startswith("scripts/") and rel.count("/") == 1 and rel.endswith(".sh"):
        if "gate" in os.path.basename(rel).lower():
            return True
    # Documentation files under docs/ are prose, not runtime auth/session/RLS code.
    if rel.startswith("docs/"):
        return False
    for seg in rel.split("/"):
        low = seg.lower()
        if (low.startswith("auth") and not low.startswith("author")) or "session" in low:
            return True
        if RLS_TOKEN_RE.search(seg) or RLS_CAMEL_RE.search(seg):
            return True
    return False


def _is_tier1_finish_path(rel):
    rel = _norm_rel(rel)
    if _is_tier3_path(rel):
        return False
    parts = rel.split("/")
    if rel.endswith(".css"):
        return True
    if rel.startswith("docs/") or rel.startswith("features/"):
        return True
    if rel.startswith("src/tests/") and (rel.endswith(".test.ts") or rel.endswith(".test.tsx")):
        return not any(seg in ("helpers", "fixtures") for seg in parts[2:-1])
    if rel.startswith("e2e/") and rel.endswith(".spec.ts"):
        return not any(seg in ("helpers", "fixtures") for seg in parts[1:-1])
    return False


def _classify_finish_tier(rels):
    if any(_is_tier3_path(r) for r in rels):
        return 3
    if rels and all(_is_tier1_finish_path(r) for r in rels):
        return 1
    return 2


def _spec_target_text(text):
    """Extract frontmatter + target-bearing sections of a spec (excluding Problem/Related/Risks
    historical citations). Falls back to full body if the document has no ## headings."""
    chunks = []
    lines = text.splitlines(keepends=True)
    body_start = 0
    if lines and lines[0].rstrip("\r\n") == "---":
        for i in range(1, len(lines)):
            if lines[i].rstrip("\r\n") == "---":
                chunks.append("".join(lines[1:i]))
                body_start = i + 1
                break
    body = "".join(lines[body_start:])
    headings = list(re.finditer(r"(?m)^##\s+(.+)$", body))
    if not headings:
        chunks.append(body)
        return "\n".join(chunks)
    non_target_heads = (
        "problem", "related", "alternatives", "risks", "non-goals",
        "background", "context", "motivation", "references", "history", "rollback",
    )
    for idx, m in enumerate(headings):
        title = m.group(1).strip().lower()
        if any(title.startswith(h) for h in non_target_heads):
            continue
        end = headings[idx + 1].start() if idx + 1 < len(headings) else len(body)
        chunks.append(body[m.start():end])
    return "\n".join(chunks)


def _spec_has_tier3_target(text):
    scoped = _spec_target_text(text)
    cleaned = re.sub(r"https?://\S+", "", scoped)
    if TIER3_BARE_BASENAME_RE.search(cleaned):
        return True
    for m in SPEC_PATH_RE.finditer(cleaned):
        tok = m.group(1).rstrip(".,:;`'\"])")
        tok = _norm_rel(tok)
        if not tok or tok.startswith(("features/", "done/", "docs/")):
            continue
        if _is_tier3_path(tok):
            return True
    return False

def _spec_appetite_blast(text):
    m_sec = re.search(r"(?im)^##\s+Appetite\b.*?(?=^##\s+|\Z)", text, re.DOTALL)
    if not m_sec:
        return None
    m = re.search(r"blast\s+radius\s*:\s*\*{0,2}(low|normal|high)\*{0,2}", m_sec.group(0), re.IGNORECASE)
    return m.group(1).lower() if m else None


def _classify_spec_tier(infos, appetite_blast, reverses_ruling, privacy_seals):
    if appetite_blast == "high" or reverses_ruling or privacy_seals:
        return 3
    for rel, text in infos:
        if _is_tier3_path(rel) or (text and _spec_has_tier3_target(text)):
            return 3
    eff_blast = appetite_blast
    if eff_blast is None:
        rank = {"low": 0, "normal": 1, "high": 2}
        found = [b for _, text in infos if text for b in [_spec_appetite_blast(text)] if b]
        eff_blast = max(found, key=lambda x: rank[x]) if found else "normal"
    if eff_blast == "high":
        return 3
    if eff_blast == "low":
        return 0
    return 1


def _is_private_path(abs_path, rel, file_common):
    """True when the file (lexically OR via its resolved symlink target) sits under .private/
    or outside this public repo (P1630). Fails closed: any repo whose common git dir does not
    match this public repo (or the test-only REVIEW_RECEIPT_PUBLIC_COMMON_DIR override) is
    treated as private."""
    pub_override = (os.environ.get("REVIEW_RECEIPT_PUBLIC_COMMON_DIR") or "").strip()
    if pub_override:
        pub_common = os.path.realpath(pub_override)
    else:
        self_repo = _repo_of_dir(os.path.dirname(os.path.realpath(__file__)))
        if self_repo is None:
            return True
        pub_common = os.path.realpath(self_repo[1])
    if ".private" in _norm_rel(rel).split("/"):
        return True
    if os.path.realpath(file_common) != pub_common:
        return True
    real_abs = os.path.realpath(abs_path)
    if real_abs != os.path.abspath(abs_path):
        real_loc = locate(real_abs)
        if not real_loc:
            return True
        real_rf, real_key = real_loc
        real_rel = _norm_rel(real_key.split("::", 1)[1])
        if ".private" in real_rel.split("/") or os.path.realpath(os.path.dirname(real_rf)) != pub_common:
            return True
    return False
def _merge_glm_state(cur, new):
    rank = {"allowed": 0, "skipped-unknown": 1, "skipped-embargo": 2, "skipped-private": 3}
    return new if rank[new] > rank[cur] else cur


def _find_specs_for_pnum(top, num):
    """Find all spec paths under features/ (incl. done/ and archive/) matching p{num}."""
    pat = re.compile(rf"^p{re.escape(num)}(?:[_.-].*)?\.md$", re.IGNORECASE)
    found = set()
    fdir = os.path.join(top, "features")
    if os.path.isdir(fdir):
        for root, _dirs, fnames in os.walk(fdir):
            for fn in fnames:
                if pat.match(fn):
                    found.add(_norm_rel(os.path.relpath(os.path.join(root, fn), top)))
    tracked = _git(top, "ls-tree", "-r", "--name-only", "HEAD", "--", "features")
    if tracked:
        for ln in tracked.splitlines():
            ln = _norm_rel(ln.strip())
            if ln and pat.match(os.path.basename(ln)):
                found.add(ln)
    return sorted(found)


def _resolve_glm_state(kind, file_records):
    """Single-source-of-truth P1630 GLM disclosure check for plan.
    file_records: list of (abs_path, top, common, rel).
    Precedence: skipped-private > skipped-embargo > skipped-unknown > allowed."""
    for abs_path, _top, common, rel in file_records:
        if _is_private_path(abs_path, rel, common):
            return "skipped-private"
    stamp = _load_spec_stamp()
    if kind == "spec":
        state = "allowed"
        for abs_path, _top, _common, _rel in file_records:
            st, _msg = stamp.glm_allowed_detail(abs_path, allow_uncommitted_on_main=True)
            state = _merge_glm_state(state, st)
        return state
    # kind == "finish"
    state = "allowed"
    checked_tops = set()
    spec_file_re = re.compile(r"^features/(?:.*/)?p\d+.*\.md$", re.IGNORECASE)
    for _abs_path, top, _common, rel in file_records:
        norm = _norm_rel(rel)
        if spec_file_re.match(norm):
            st, _msg = stamp.glm_allowed_detail(os.path.join(top, norm), allow_uncommitted_on_main=False)
            state = _merge_glm_state(state, st)
        if top in checked_tops:
            continue
        checked_tops.add(top)
        br = _git(top, "symbolic-ref", "--short", "-q", "HEAD")
        if br == "main":
            continue
        # Non-main branch or detached HEAD: collect all P-numbers from branch name,
        # git log main..HEAD, and features/p*.md in git diff main...HEAD.
        # Any failed git discovery fails closed to skipped-unknown.
        pnums = set()
        if br:
            pnums.update(PNUM_RE.findall(br))
        log_txt = _git(top, "log", "main..HEAD", "--format=%B")
        if log_txt is None:
            state = _merge_glm_state(state, "skipped-unknown")
        elif log_txt:
            pnums.update(PNUM_RE.findall(log_txt))
        diff_txt = _git(top, "diff", "main...HEAD", "--name-only")
        if diff_txt is None:
            state = _merge_glm_state(state, "skipped-unknown")
        elif diff_txt:
            for dpath in diff_txt.splitlines():
                dnorm = _norm_rel(dpath.strip())
                if spec_file_re.match(dnorm):
                    pnums.update(PNUM_RE.findall(os.path.basename(dnorm)))
        if not pnums:
            state = _merge_glm_state(state, "skipped-unknown")
            continue
        for num in sorted(pnums):
            specs = _find_specs_for_pnum(top, num)
            if not specs:
                state = _merge_glm_state(state, "skipped-unknown")
                continue
            for srel in specs:
                st, _msg = stamp.glm_allowed_detail(os.path.join(top, srel), allow_uncommitted_on_main=False)
                state = _merge_glm_state(state, st)
    return state

def _compute_roster(kind, tier, round_kind, builder, glm_state, high_finders):
    """Compute (run_list, non_run_outcomes) from Tier x Round x Builder x GLM-state."""
    if tier == 0:
        return [], {s: "not triggered" for s in SLOTS}
    glm_allowed = (glm_state == "allowed")
    glm_promotes_codex = glm_state in ("skipped-embargo", "skipped-unknown")
    is_codex_builder = (builder == "codex" or builder.startswith("codex-") or builder == "dsh-codex")
    run_set = set()
    non_run = {}
    if round_kind == "first":
        run_set.add("gemini")
        if glm_allowed:
            run_set.add("glm")
        else:
            non_run["glm"] = GLM_SKIP_OUTCOME[glm_state]
        if tier == 1:
            if glm_promotes_codex:
                run_set.add("codex")
            else:
                non_run["codex"] = "not triggered"
            non_run["opus"] = "not triggered"
        elif tier == 2:
            if not is_codex_builder or glm_promotes_codex:
                run_set.add("codex")
            else:
                non_run["codex"] = "skipped (same-vendor builder)"
            non_run["opus"] = "not triggered"
        else:  # tier == 3
            if not is_codex_builder or glm_promotes_codex:
                run_set.add("codex")
            else:
                non_run["codex"] = "skipped (same-vendor builder)"
            run_set.add("opus")
    else:  # freshness
        hf = set(high_finders)
        run_set.add("gemini")
        want_glm = ("glm" in hf) or (kind == "spec" and not hf)
        if want_glm and glm_allowed:
            run_set.add("glm")
        elif not glm_allowed:
            non_run["glm"] = GLM_SKIP_OUTCOME[glm_state]
        else:
            non_run["glm"] = "skipped (freshness diet)"
        if "codex" in hf:
            run_set.add("codex")
        else:
            non_run["codex"] = "not triggered" if tier == 1 else "skipped (freshness diet)"
        # Opus never auto-re-runs on freshness rounds.
        non_run["opus"] = "skipped (freshness diet)" if tier == 3 else "not triggered"
    run_list = [s for s in SLOTS if s in run_set]
    ordered_non_run = {s: non_run[s] for s in SLOTS if s not in run_set}
    return run_list, ordered_non_run


# P1808: automated Codex reviews are held to a weekly and a daily run budget by ~/.agents/bin/codex-budget.
# P1818: the helper also reads the weekly window Codex itself records (founder-approved narrow exception,
# decisions 2026-12-09); the stricter of that and our own run count wins, and `source` names which decided.
CODEX_BUDGET_SOURCES = ("codex-record", "run-count", "both", "fail-open")
CODEX_BUDGET_VERDICTS = ("ok", "day-full", "week-full")
CODEX_BUDGET_ENV = "REVIEW_PLAN_CODEX_BUDGET"        # test override; named in the reason when used
CODEX_BUDGET_BIN_ENV = "REVIEW_PLAN_CODEX_BUDGET_BIN"  # test override for the helper's path
CODEX_BUDGET_TIMEOUT = 10


def _codex_budget(override, source, note=""):
    """The budget verdict as a dict whose `reason` is always a string. Anything that goes wrong is
    `ok` with the reason: a broken budget never removes a reviewer, it only stops saving quota."""
    if override is not None:
        return {"verdict": override, "reason": f"override ({source})"}
    custom = os.environ.get(CODEX_BUDGET_BIN_ENV, "").strip()
    helper = custom or os.path.expanduser("~/.agents/bin/codex-budget")
    tail = (f" [helper from {CODEX_BUDGET_BIN_ENV}]" if custom else "") + note
    try:
        r = subprocess.run([helper, "--json"], capture_output=True, timeout=CODEX_BUDGET_TIMEOUT,
                           stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError) as e:
        return {"verdict": "ok", "reason": f"budget helper unavailable: {type(e).__name__} (fail open){tail}"}
    try:
        out = json.loads(r.stdout.decode("utf-8", errors="replace")) if r.returncode == 0 else None
    except ValueError:
        out = None
    if not isinstance(out, dict) or out.get("verdict") not in CODEX_BUDGET_VERDICTS:
        return {"verdict": "ok", "reason": f"budget helper gave no verdict (exit {r.returncode}) (fail open){tail}"}
    res = {"verdict": out["verdict"]}
    res.update({k: out[k] for k in ("week_used", "day_used", "week_cap", "day_cap")
                if isinstance(out.get(k), int) and not isinstance(out.get(k), bool)})
    if out.get("source") in CODEX_BUDGET_SOURCES:
        res["source"] = out["source"]
    res["reason"] = (out.get("reason") if isinstance(out.get("reason"), str) and out.get("reason")
                     else "helper gave no reason") + tail
    return res


def _apply_codex_budget(run_list, non_run, verdict, tier, high_finders, round_kind, promoted_after_glm):
    """Applied last, after _compute_roster and the P1766 promotion. Only a Codex that would run is
    touched. week-full removes it everywhere. day-full keeps it on Tier 3, on a freshness round where
    Codex re-checks a HIGH of its own, and whenever the job would otherwise have only Gemini: it removes
    Codex when GLM is in this run, or when Codex was promoted (P1766) after a round GLM reviewed —
    without that second case the promotion would only move the run to the job's next round."""
    if "codex" not in run_list or verdict == "ok":
        return run_list, non_run
    if verdict == "day-full" and (tier >= 3 or (round_kind == "freshness" and "codex" in high_finders)
                                  or not ("glm" in run_list or promoted_after_glm)):
        return run_list, non_run
    outcome = "skipped (codex weekly budget)" if verdict == "week-full" else "skipped (codex daily budget)"
    run_list = [s for s in run_list if s != "codex"]
    non_run = dict(non_run, codex=outcome)
    return run_list, {s: non_run[s] for s in SLOTS if s in non_run}


def cmd_plan(argv):
    usage = ("usage: review_receipt.py plan --kind finish|spec [--round first|freshness] "
             "[--after SNAPSHOT] [--appetite-blast low|normal|high] [--reverses-ruling] "
             "[--privacy-seals] [--glm-state allowed|skipped-embargo|skipped-unknown|skipped-private] "
             "[--high-finders CSV] [--builder ID] [--codex-budget ok|day-full|week-full] [--json] -- FILE...")
    head, files = (argv[:argv.index("--")], argv[argv.index("--") + 1:]) if "--" in argv else (argv, [])
    opts = {}
    single = {"--kind", "--round", "--after", "--appetite-blast", "--glm-state", "--high-finders", "--builder",
              "--codex-budget"}
    flags = {"--reverses-ruling", "--privacy-seals", "--json"}
    bare, i = [], 0
    while i < len(head):
        a = head[i]
        if a in single:
            if a in opts:
                _warn(usage + f" ({a} given twice)")
                return 2
            if i + 1 >= len(head):
                _warn(usage)
                return 2
            opts[a] = head[i + 1]
            i += 2
        elif a in flags:
            opts[a] = True
            i += 1
        elif a.startswith("--"):
            _warn(usage + f" (unknown option {a})")
            return 2
        else:
            bare.append(a)
            i += 1
    if "--" not in argv:
        files = bare
    elif bare:
        _warn(usage)
        return 2
    if not files:
        _warn(usage)
        return 2

    kind = opts.get("--kind")
    if kind not in ("finish", "spec"):
        _warn(usage + " (--kind must be finish or spec)")
        return 2
    round_kind = opts.get("--round", "first")
    if round_kind not in ("first", "freshness"):
        _warn(usage + " (--round must be first or freshness)")
        return 2
    appetite_blast = opts.get("--appetite-blast")
    if appetite_blast is not None and appetite_blast not in BLAST_LEVELS:
        _warn(usage + " (--appetite-blast must be low, normal or high)")
        return 2
    glm_override = opts.get("--glm-state")
    if glm_override is not None and glm_override not in GLM_STATES:
        _warn(usage + " (invalid --glm-state)")
        return 2
    budget_override, budget_source, budget_note = opts.get("--codex-budget"), "--codex-budget", ""
    if budget_override is not None and budget_override not in CODEX_BUDGET_VERDICTS:
        _warn(usage + " (--codex-budget must be ok, day-full or week-full)")
        return 2
    env_budget = os.environ.get(CODEX_BUDGET_ENV, "").strip()
    if budget_override is None and env_budget:
        if env_budget in CODEX_BUDGET_VERDICTS:
            budget_override, budget_source = env_budget, CODEX_BUDGET_ENV
        else:  # a stray value must not stop /finish at the planner: ignore it, and say so
            budget_note = f" [ignored invalid {CODEX_BUDGET_ENV}]"
            _warn(f"review_receipt: ignoring {CODEX_BUDGET_ENV}={env_budget!r} (not ok, day-full or week-full)")
    builder_override = opts.get("--builder")
    if builder_override is not None and not BUILDER_RE.match(builder_override):
        _warn(usage + " (invalid --builder)")
        return 2
    high_finders = []
    if "--high-finders" in opts:
        raw_hf = opts["--high-finders"].strip()
        if raw_hf:
            allowed_hf = set(SLOTS) | {CRITERIA_PEER}
            for tok in raw_hf.split(","):
                tok = tok.strip().lower()
                if not tok or tok not in allowed_hf:
                    _warn(usage + f" (unknown --high-finders entry {tok!r})")
                    return 2
                if tok not in high_finders:
                    high_finders.append(tok)

    # Fail-closed input file validation (mirroring snapshot: exit 1 on missing/unreadable/non-repo).
    missing = [p for p in files if not os.path.lexists(p) and not _deleted_tracked(p)]
    if missing:
        print("review_receipt: REFUSED (plan) — no such file: " + ", ".join(missing), file=sys.stderr)
        return 1
    file_records = []
    for p in files:
        loc = locate(p)
        if not loc:
            print(f"review_receipt: REFUSED (plan) — not in a git repo: {p}", file=sys.stderr)
            return 1
        h = fingerprint(p)
        if h is None:
            print(f"review_receipt: REFUSED (plan) — cannot read {p}", file=sys.stderr)
            return 1
        rf, key = loc
        top, rel = key.split("::", 1)
        file_records.append((os.path.abspath(p), top, os.path.dirname(rf), _norm_rel(rel)))

    # Validate --after if provided (exit 2 on invalid/non-reviewed snapshot).
    prev_body = None
    prior = None
    after = opts.get("--after")
    if after is not None:
        if round_kind != "freshness":
            _warn("review_receipt: plan: --after requires --round freshness")
            return 2
        try:
            prev_body = _load_snapshot(after)
        except Exception:
            _warn(f"review_receipt: plan: cannot read --after snapshot {after}")
            return 2
        _c, misplaced = snapshot_store_check(after, prev_body)
        if misplaced:
            _warn(f"review_receipt: plan: --after: {misplaced}")
            return 2
        cur_tops = {r[1] for r in file_records}
        if not (_snap_tops(prev_body) & cur_tops):
            _warn("review_receipt: plan: --after names a snapshot from another worktree")
            return 2
        prior = _tallies(_snapshot_common(after)).get(os.path.basename(after))
        if not prior or prior.get("status") != "reviewed":
            _warn("review_receipt: plan: --after names a snapshot with no reviewed tally")
            return 2
        if prior.get("kind") != kind:
            _warn(f"review_receipt: plan: --after names a {prior.get('kind')} round; this one is {kind}")
            return 2

    reverses_ruling = bool(opts.get("--reverses-ruling"))
    privacy_seals = bool(opts.get("--privacy-seals"))
    if kind == "finish":
        tier = _classify_finish_tier([r[3] for r in file_records])
    else:
        spec_infos = []
        for abs_path, _top, _common, rel in file_records:
            try:
                with open(abs_path, "rb") as f:
                    txt = f.read().decode("utf-8", errors="replace")
            except OSError:
                print(f"review_receipt: REFUSED (plan) — cannot read {abs_path}", file=sys.stderr)
                return 1
            spec_infos.append((rel, txt))
        tier = _classify_spec_tier(spec_infos, appetite_blast, reverses_ruling, privacy_seals)

    if round_kind == "freshness" and prev_body is not None:
        if isinstance((prior or {}).get("tier"), int) and prior["tier"] in (1, 2, 3):
            prev_tier = prior["tier"]
        elif kind == "finish":
            prev_rels = [_norm_rel(k.split("::", 1)[1])
                         for m in (prev_body.get("groups") or {}).values() for k in m]
            prev_tier = _classify_finish_tier(prev_rels)
        else:
            prev_infos = []
            for m in (prev_body.get("groups") or {}).values():
                for k, v in m.items():
                    prel = _norm_rel(k.split("::", 1)[1])
                    ptxt = ""
                    if isinstance(v, (list, tuple)) and v and isinstance(v[0], str):
                        try:
                            with open(v[0], "rb") as f:
                                ptxt = f.read().decode("utf-8", errors="replace")
                        except OSError:
                            ptxt = ""
                    prev_infos.append((prel, ptxt))
            prev_tier = _classify_spec_tier(prev_infos, None, False, False)
        # A freshness round following a reviewed --after round never drops to skip (0).
        tier = max(tier, prev_tier, 1)
    builder = builder_override if builder_override is not None else detect_builder()
    glm_state = glm_override if glm_override is not None else _resolve_glm_state(kind, file_records)
    run_list, non_run = _compute_roster(kind, tier, round_kind, builder, glm_state, high_finders)
    if (kind == "finish" and prior and tier >= 2 and "codex" not in run_list
            and (prior.get("reviewers") or {}).get("codex") != "ok"
            and not (builder == "codex" or builder.startswith("codex-") or builder == "dsh-codex")):
        # P1766: two clean rounds should not be Gemini alone twice.
        run_list = [s for s in SLOTS if s in run_list or s == "codex"]
        non_run.pop("codex", None)
        promoted_after_glm = (prior.get("reviewers") or {}).get("glm") == "ok"
    else:
        promoted_after_glm = False
    codex_budget = _codex_budget(budget_override, budget_source, budget_note)
    run_list, non_run = _apply_codex_budget(run_list, non_run, codex_budget["verdict"], tier, high_finders,
                                            round_kind, promoted_after_glm)
    result = {
        "kind": kind,
        "tier": "skip" if tier == 0 else tier,
        "builder": builder,
        "round": round_kind,
        "glm_state": glm_state,
        "run": run_list,
        "non_run_outcomes": non_run,
        "code_criteria_subagent": "skip",
        "codex_budget": codex_budget,
    }
    if tier == 0:
        result["skip_reason"] = "Spec review skipped (low blast radius)"

    if opts.get("--json"):
        print(json.dumps(result, indent=2))
    elif tier == 0:
        print(result["skip_reason"])
    else:
        print(f"tier: {result['tier']}")
        print(f"builder: {result['builder']}")
        print(f"round: {result['round']}")
        print(f"glm_state: {result['glm_state']}")
        print("run: " + (", ".join(run_list) if run_list else "none"))
        print("non_run_outcomes: " + (", ".join(f"{k}={v}" for k, v in non_run.items()) or "none"))
        print(f"code_criteria_subagent: {result['code_criteria_subagent']}")
        print(f"codex_budget: {codex_budget['verdict']} ({codex_budget['reason']})")
    return 0


def main(argv):
    cmds = {"snapshot": cmd_snapshot, "write": cmd_write, "check": cmd_check, "waive": cmd_waive,
            "tally": cmd_tally, "plan": cmd_plan, "resolve": cmd_resolve}
    if not argv or argv[0] not in cmds:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        return cmds[argv[0]](argv[1:])
    except OSError as e:
        print(f"review_receipt: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
