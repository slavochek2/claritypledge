#!/usr/bin/env bash
# Forced-command read-only SSH collector for Mac Kanban (P1759, split from P1756).
# Installed to /usr/local/bin/cp-devbox-kanban-collector (root:root 0755) and
# pinned in ~/.ssh/authorized_keys with:
#   command="/usr/local/bin/cp-devbox-kanban-collector",restrict <pubkey>
#
# Strict argument grammar (zero shell interpolation):
#   list                  -> bounded JSON of worktrees + feature metadata
#   spec <slot> <pNNNN>   -> bounded JSON { frontmatter, content } for one spec
# (No `holds`: it ran a script out of the writable checkout, i.e. executed checkout code
#  as the forced-command user. That belongs to P1756's /day-cp probe, not to this collector.)
#
# Trust model: the checkout is WRITABLE by autonomous agents, so this script never runs git and never
# executes anything from it (git would read .git/config: core.fsmonitor and hooks execute code). It only
# reads plain files:
#   - worktrees come from <repo>/.git/worktrees/*/gitdir and HEAD, and a slot counts only if its resolved
#     path is a direct child named wN of the fixed trusted directory TRUSTED_WORKTREES_DIR;
#   - every file is opened with O_NOFOLLOW|O_NONBLOCK relative to an opened directory fd and fstat'ed on
#     that fd (regular file, size cap), so a swapped symlink or a FIFO is rejected without blocking.
#
# Scope versus the local board scanner: top level of features/ plus the first level of features/done/ and
# features/archive/. Dated sprint folders below done/ and uat/ research/ are NOT listed (the local board
# scans them); ids are listed once, first hit wins.
set -euo pipefail

REPO_ROOT="${DEVBOX_REPO_DIR:-$HOME/projects/claritypledge}"
# The trusted directory slot checkouts must live directly under. A REQUIRED constant, set when this
# root-owned script is installed (replace the placeholder below; tests and the installer may instead export
# DEVBOX_WORKTREES_DIR). It has no default: a default under the writable checkout would let an agent choose
# what is trusted. It must be an absolute, normalized path with no symlink in any component.
TRUSTED_WORKTREES_DIR="${DEVBOX_WORKTREES_DIR:-@@TRUSTED_WORKTREES_DIR@@}"
if [ -z "$TRUSTED_WORKTREES_DIR" ] || [ "$TRUSTED_WORKTREES_DIR" = "@@TRUSTED_WORKTREES_DIR@@" ]; then
  echo "rejected: trusted worktrees dir is not configured (install-time constant)" >&2
  exit 2
fi
HOST_ID="${DEVBOX_HOST_ID:-devbox}"
MAX_LIST_BYTES="${DEVBOX_MAX_LIST_BYTES:-1048576}"
MAX_SPEC_BYTES="${DEVBOX_MAX_SPEC_BYTES:-262144}"

CMD_RAW="${SSH_ORIGINAL_COMMAND:-${1:-}}"
if [ -z "$CMD_RAW" ]; then
  echo "rejected: empty command" >&2
  exit 2
fi

# Strict allowlist grammar: ONLY exact subcommands and alphanumeric args separated by single ASCII spaces.
if ! [[ "$CMD_RAW" =~ ^(list|spec\ (main|w[0-9]+)\ p[0-9]{1,6}(_[A-Za-z0-9._-]{1,120})?)$ ]]; then
  echo "rejected: command does not match allowlisted grammar" >&2
  exit 2
fi

set -f
IFS=' ' read -r -a ARGS <<< "$CMD_RAW"
set +f

SUBCMD="${ARGS[0]:-}"
SLOT="${ARGS[1]:-}"
SPEC_ID="${ARGS[2]:-}"

case "$SUBCMD" in
  list|spec) ;;
  *)
    echo "rejected: unknown command" >&2
    exit 2
    ;;
esac

exec python3 -I - "$SUBCMD" "$REPO_ROOT" "$TRUSTED_WORKTREES_DIR" "$HOST_ID" "$MAX_LIST_BYTES" "$MAX_SPEC_BYTES" "$SLOT" "$SPEC_ID" <<'PY'
import json, math, os, re, stat, sys

mode, repo_arg, trusted_arg, host_id, max_list, max_spec, want_slot, want_spec = sys.argv[1:9]
MAX_LIST = int(max_list)
MAX_SPEC = int(max_spec)


def trusted_root_or_die(path, label="trusted worktrees dir"):
    """The trusted dir must be absolute, normalized, and every component a real directory (lstat, no symlink).
    Never realpath it: following a symlink would let whoever controls the link choose what is trusted."""
    if not path.startswith("/") or os.path.normpath(path) != path or "\0" in path:
        print("rejected: " + label + " must be an absolute normalized path", file=sys.stderr)
        sys.exit(2)
    cur = "/"
    for part in [p for p in path.split("/") if p]:
        cur = os.path.join(cur, part)
        try:
            st = os.lstat(cur)
        except OSError:
            print("rejected: " + label + " does not exist", file=sys.stderr)
            sys.exit(2)
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
            print("rejected: " + label + " chain contains a symlink or non-directory", file=sys.stderr)
            sys.exit(2)
    return path


REPO = trusted_root_or_die(repo_arg, "repo dir")
TRUSTED = trusted_root_or_die(trusted_arg)

DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
FEATURE_FILE_RE = re.compile(r"^(p[0-9]+_[A-Za-z0-9._-]+)\.md$")  # id = file stem, as on the local board
FRONTMATTER_MAX_LINES = 200  # the closing fence must appear within this many lines of the top
VALID_STATUS = {"backlog", "week", "today", "in-progress", "blocked", "qa", "done", "all-done", "draft", "rejected"}
VALID_TYPE = {"story", "bug", "task", "comment", "change-request"}
MAX_FILES_PER_DIR = 2000
FEATURE_FILE_CAP = 262144


def read_regular(name, dir_fd=None, cap=FEATURE_FILE_CAP):
    """Read a regular file from an opened fd. None for symlinks, FIFOs, devices, oversize, errors."""
    try:
        fd = os.open(name, FILE_FLAGS, dir_fd=dir_fd)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_size > cap:
            return None
        data = b""
        while len(data) <= cap:
            chunk = os.read(fd, min(65536, cap + 1 - len(data)))
            if not chunk:
                break
            data += chunk
        if len(data) > cap:
            return None
        return data.decode("utf-8", "replace")
    except OSError:
        return None
    finally:
        os.close(fd)


def open_dir(name, dir_fd=None):
    try:
        return os.open(name, DIR_FLAGS, dir_fd=dir_fd)
    except OSError:
        return None


def branch_from_head(text):
    m = re.match(r"^ref: refs/heads/([A-Za-z0-9._/-]+)\s*$", text or "")
    if m and ".." not in m.group(1):
        return m.group(1)[:120]
    return "detached"


def discover_worktrees():
    """[(slot, real_path, branch)] from plain files only. No git, nothing executed."""
    found = []
    gitdir = os.path.join(REPO, ".git")
    if os.path.islink(gitdir) or not os.path.isdir(gitdir):
        return found
    found.append(("main", REPO, branch_from_head(read_regular(os.path.join(gitdir, "HEAD"), cap=512))))
    wdir = os.path.join(gitdir, "worktrees")
    try:
        names = sorted(os.listdir(wdir))
    except OSError:
        names = []
    seen = {"main"}
    for n in names[:500]:
        if not re.match(r"^[A-Za-z0-9._-]{1,64}$", n):
            continue
        gd = read_regular(os.path.join(wdir, n, "gitdir"), cap=4096)
        if not gd:
            continue
        gd = gd.strip()
        if not gd.endswith("/.git"):
            continue
        # Lexical, never realpath: only a direct child named wN of the trusted directory counts, and that
        # child must itself be a real directory (lstat), not a symlink. A registry entry pointing anywhere
        # else (the registry is writable) is ignored.
        wt = os.path.normpath(os.path.dirname(gd))
        if os.path.dirname(wt) != TRUSTED:
            continue
        slot = os.path.basename(wt)
        if not re.match(r"^w[0-9]+$", slot) or slot in seen:
            continue
        try:
            wst = os.lstat(wt)
        except OSError:
            continue
        if stat.S_ISLNK(wst.st_mode) or not stat.S_ISDIR(wst.st_mode):
            continue
        seen.add(slot)
        found.append((slot, wt, branch_from_head(read_regular(os.path.join(wdir, n, "HEAD"), cap=512))))
    return found


def scalar(val, max_len=240):
    if val is None:
        return ""
    return str(val).replace("\r", " ").replace("\n", " ").replace("\t", " ").strip()[:max_len]


def parse_frontmatter(text):
    """Frontmatter only when the opening fence is the first line AND a closing fence follows within
    FRONTMATTER_MAX_LINES lines. Otherwise the whole text is body (a stray later --- is not a fence)."""
    fm = {}
    body = text
    lines = text.split("\n")
    if lines and lines[0].rstrip("\r") == "---":
        close = None
        for idx in range(1, min(len(lines), FRONTMATTER_MAX_LINES + 1)):
            if lines[idx].rstrip() == "---":
                close = idx
                break
        if close is not None:
            body = "\n".join(lines[close + 1:])
            for line in lines[1:close]:
                m = re.match(r"^([A-Za-z0-9_]+):\s*(.*)$", line.strip())
                if not m:
                    continue
                k, v = m.group(1), m.group(2).strip()
                if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                    v = v[1:-1]
                fm[k] = v
    return fm, body


def parse_tags(raw):
    raw = (raw or "").strip()
    if raw.startswith("[") and raw.endswith("]"):
        items = [scalar(x.strip().strip("'\""), 48) for x in raw[1:-1].split(",")]
        return [x for x in items if x][:20]
    return []


def spec_dirs(wt):
    """Yield opened (dir_fd) for features/, features/done, features/archive of a worktree. Caller closes."""
    rfd = open_dir(wt)
    if rfd is None:
        return []
    out = []
    try:
        ffd = open_dir("features", rfd)
        if ffd is None:
            return []
        out.append(ffd)
        for sub in ("done", "archive"):
            sfd = open_dir(sub, ffd)
            if sfd is not None:
                out.append(sfd)
    except BaseException:
        close_all(out)  # never leak the partial opens
        raise
    finally:
        os.close(rfd)
    return out


def completed_at_or_none(raw):
    v = scalar(raw, 32)
    return v if re.match(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$", v) else None


def close_all(fds):
    for fd in fds:
        try:
            os.close(fd)
        except OSError:
            pass


def finite_rank(raw):
    try:
        r = float(raw)
    except (TypeError, ValueError):
        return 999.0
    return r if math.isfinite(r) and r >= 0 else 999.0


def encoded_size(obj):
    return len(json.dumps(obj, ensure_ascii=True, allow_nan=False).encode("utf-8")) + 1


def dump(obj, cap):
    payload = json.dumps(obj, ensure_ascii=True, allow_nan=False)
    if len(payload.encode("utf-8")) > cap:
        print("rejected: output exceeds size cap", file=sys.stderr)
        sys.exit(3)
    print(payload)


if mode == "list":
    worktrees = []
    for slot, wt, branch in discover_worktrees():
        features = []
        seen_ids = set()
        fds = spec_dirs(wt)
        try:
            for dfd in fds:
                try:
                    for name in sorted(os.listdir(dfd))[:MAX_FILES_PER_DIR]:
                        m = FEATURE_FILE_RE.match(name)
                        if not m or m.group(1) in seen_ids:
                            continue
                        text = read_regular(name, dir_fd=dfd)
                        if text is None:
                            continue
                        fid = m.group(1)
                        seen_ids.add(fid)
                        fm, body = parse_frontmatter(text)
                        title = ""
                        for line in body.splitlines():
                            if line.startswith("# "):
                                title = scalar(line[2:], 200)
                                break
                        status = scalar(fm.get("status", "backlog"), 32)
                        ftype = scalar(fm.get("type", "task"), 32)
                        features.append({
                            "id": fid,
                            "title": title or fid,
                            "status": status if status in VALID_STATUS else "backlog",
                            "type": ftype if ftype in VALID_TYPE else "task",
                            "rank": finite_rank(fm.get("rank", 999)),
                            "tags": parse_tags(fm.get("tags", "")),
                            "workstream": scalar(fm.get("workstream", ""), 64) or None,
                            "delivery_stage": scalar(fm.get("delivery_stage", ""), 64) or None,
                            "completed_at": completed_at_or_none(fm.get("completed_at")),
                            "readOnly": True,
                            "remoteHost": host_id,
                            "remoteSlot": slot,
                        })
                except OSError:
                    pass
        finally:
            close_all(fds)
        worktrees.append({
            "id": f"{host_id}:{slot}",
            "host": host_id,
            "slot": slot,
            "branch": branch,
            "label": f"[{host_id}] {slot} · {branch}",
            "readOnly": True,
            "truncated": False,
            "features": features,
        })
    result = {"host": host_id, "worktrees": worktrees}
    # Over the cap: drop features from the largest worktree and flag it, rather than rejecting everything.
    # Size is tracked incrementally: each feature is serialized once, and a drop subtracts its known size
    # instead of re-serializing the whole result. It is only an estimate (the last feature has no separator),
    # so a second loop re-measures the real size and keeps dropping until it fits.
    feat_size = {id(f): len(json.dumps(f, ensure_ascii=True, allow_nan=False).encode("utf-8")) + 2
                 for w in worktrees for f in w["features"]}  # +2: the ", " separator
    total = encoded_size(result)

    def drop_from_largest(fraction):
        global total
        biggest = max(worktrees, key=lambda w: len(w["features"]))
        if not biggest["features"]:
            print("rejected: output exceeds size cap even with no features", file=sys.stderr)
            sys.exit(3)
        drop = max(1, int(len(biggest["features"]) * fraction))
        for f in biggest["features"][-drop:]:
            total -= feat_size[id(f)]
        del biggest["features"][-drop:]
        if not biggest["truncated"]:
            biggest["truncated"] = True
            total += 1  # `"truncated": false` -> `true` shrinks by one byte; count growth defensively
        return drop

    while total > MAX_LIST:
        drop_from_largest(0.1)
    # The estimate is only an estimate: re-measure for real and keep dropping until it truly fits.
    # Exit 3 for size is therefore impossible unless even an empty list is over the cap.
    while encoded_size(result) - 1 > MAX_LIST:
        drop_from_largest(0.0)
    dump(result, MAX_LIST)
else:
    target = None
    for slot, wt, _branch in discover_worktrees():
        if slot == want_slot:
            target = wt
            break
    if target is None:
        print("not found: worktree slot", file=sys.stderr)
        sys.exit(4)
    # `pNNNN_stem` names exactly one file; a bare `pNNNN` matches by prefix.
    exact = (want_spec + ".md") if "_" in want_spec else None
    prefix = want_spec + "_"
    text = None
    fds = spec_dirs(target)
    try:
        for dfd in fds:
            if text is not None:
                break
            try:
                for name in sorted(os.listdir(dfd))[:MAX_FILES_PER_DIR]:
                    hit = (name == exact) if exact else (name.startswith(prefix) and name.endswith(".md"))
                    if hit:
                        text = read_regular(name, dir_fd=dfd, cap=MAX_SPEC)
                        if text is not None:
                            break
            except OSError:
                pass
    finally:
        close_all(fds)
    if text is None:
        print("not found: spec", file=sys.stderr)
        sys.exit(4)
    fm, body = parse_frontmatter(text)
    safe_fm = {k: scalar(v, 240) for k, v in fm.items()}
    dump({"frontmatter": safe_fm, "content": body}, MAX_SPEC * 2)
PY
