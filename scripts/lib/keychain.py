#!/usr/bin/env python3
"""keychain.py — P1239 critical-credential store on the macOS login keychain.

Every item this creates carries an EMPTY trusted-application list. macOS then
demands human authorization on *every* read: there is no time window, no unlock
command, and no state to remember. The authorization gates one ACCESS, not a
period (P1239 Invariants).

Why Security.framework instead of `security(1)`:
  `security add-generic-password -w <value>` puts the secret in argv, where any
  process can read it out of `ps` for the lifetime of the call. P1239 Done-When
  forbids that. Here `add` takes the value on stdin and hands it to the framework
  in memory, so it never becomes an argument.

Subcommands (service = the keychain service name; account = $USER):
  add <service>       value on stdin; creates/replaces with an empty-ACL item
  get <service>       value to stdout; triggers the authorization dialog
  exists <service>    0 if present, 1 if not — never decrypts, never prompts
  acl <service>...    prints trusted-app count per item — never prompts
  delete <service>    removes the item

Override approval (P1444) — a dedicated item whose VALUE is meaningless; reading
it is the point, because the read raises the keychain dialog:
  approval-enroll     create/replace the approval item (random value, empty ACL)
  approval-acl        acl for the approval item — never prompts
  approval-get [why]  announce, then read it (the dialog); nothing on stdout;
                      exit 0 only on Allow with a non-empty value
  hud-build [--force] build/refresh the cached macOS context HUD binary (P1754)

Exit codes: 0 ok · 1 not found/usage · 2 denied or auth failure · 3 framework error
"""
import ctypes
import ctypes.util
import datetime
import os
import subprocess
import sys
import fcntl
import hashlib
import json
import re
import select
import shlex
import stat
import tempfile
import time
from ctypes import POINTER, byref, c_char_p, c_long, c_uint32, c_void_p

sec = ctypes.CDLL(ctypes.util.find_library("Security"))
cf = ctypes.CDLL(ctypes.util.find_library("CoreFoundation"))

KCF_UTF8 = 0x08000100
ERR_USER_CANCELED = -128        # errSecUserCanceled — the human clicked Deny
ERR_ITEM_NOT_FOUND = -25300
ERR_AUTH_FAILED = -25293

cf.CFArrayGetCount.restype = c_long
cf.CFArrayGetCount.argtypes = [c_void_p]
cf.CFArrayGetValueAtIndex.restype = c_void_p
cf.CFArrayGetValueAtIndex.argtypes = [c_void_p, c_long]
cf.CFArrayCreate.restype = c_void_p
cf.CFArrayCreate.argtypes = [c_void_p, c_void_p, c_long, c_void_p]
cf.CFStringCreateWithCString.restype = c_void_p
cf.CFStringCreateWithCString.argtypes = [c_void_p, c_char_p, c_uint32]
cf.CFDataGetLength.restype = c_long
cf.CFDataGetLength.argtypes = [c_void_p]
cf.CFDataGetBytePtr.restype = c_void_p
cf.CFDataGetBytePtr.argtypes = [c_void_p]

sec.SecKeychainFindGenericPassword.restype = c_uint32
sec.SecKeychainFindGenericPassword.argtypes = [
    c_void_p, c_uint32, c_char_p, c_uint32, c_char_p,
    POINTER(c_uint32), POINTER(c_void_p), POINTER(c_void_p)]
sec.SecKeychainAddGenericPassword.restype = c_uint32
sec.SecKeychainAddGenericPassword.argtypes = [
    c_void_p, c_uint32, c_char_p, c_uint32, c_char_p,
    c_uint32, c_void_p, POINTER(c_void_p)]
sec.SecKeychainItemDelete.restype = c_uint32
sec.SecKeychainItemDelete.argtypes = [c_void_p]
sec.SecKeychainItemFreeContent.restype = c_uint32
sec.SecKeychainItemFreeContent.argtypes = [c_void_p, c_void_p]
CLASS_GENERIC_PASSWORD = 0x67656E70   # 'genp'
ATTR_SERVICE = 0x73766365             # 'svce'
ATTR_ACCOUNT = 0x61636374             # 'acct'


class SecKeychainAttribute(ctypes.Structure):
    _fields_ = [("tag", c_uint32), ("length", c_uint32), ("data", c_void_p)]


class SecKeychainAttributeList(ctypes.Structure):
    _fields_ = [("count", c_uint32), ("attr", POINTER(SecKeychainAttribute))]


sec.SecKeychainItemCreateFromContent.restype = c_uint32
sec.SecKeychainItemCreateFromContent.argtypes = [
    c_uint32, POINTER(SecKeychainAttributeList), c_uint32, c_void_p,
    c_void_p, c_void_p, POINTER(c_void_p)]
sec.SecKeychainItemCopyAccess.restype = c_uint32
sec.SecKeychainItemCopyAccess.argtypes = [c_void_p, POINTER(c_void_p)]
sec.SecKeychainItemSetAccess.restype = c_uint32
sec.SecKeychainItemSetAccess.argtypes = [c_void_p, c_void_p]
sec.SecAccessCreate.restype = c_uint32
sec.SecAccessCreate.argtypes = [c_void_p, c_void_p, POINTER(c_void_p)]
sec.SecAccessCopyACLList.restype = c_uint32
sec.SecAccessCopyACLList.argtypes = [c_void_p, POINTER(c_void_p)]
sec.SecACLCopyContents.restype = c_uint32
sec.SecACLCopyContents.argtypes = [
    c_void_p, POINTER(c_void_p), POINTER(c_void_p), POINTER(c_uint32)]
sec.SecACLGetAuthorizations.restype = c_uint32
sec.SecACLGetAuthorizations.argtypes = [c_void_p, POINTER(c_uint32), POINTER(c_uint32)]
sec.SecTrustedApplicationCopyData.restype = c_uint32
sec.SecTrustedApplicationCopyData.argtypes = [c_void_p, POINTER(c_void_p)]

ACCOUNT = os.environ.get("USER", "")


def _signed(status):
    """OSStatus comes back unsigned; Apple documents these as negative."""
    return status - (1 << 32) if status >= (1 << 31) else status


def _find(service, want_password):
    """Locate an item. With want_password=False this never decrypts, so it
    never prompts — that is what makes `exists` and `acl` dialog-free."""
    svc = service.encode()
    acct = ACCOUNT.encode()
    item = c_void_p()
    if want_password:
        length = c_uint32()
        data = c_void_p()
        st = sec.SecKeychainFindGenericPassword(
            None, len(svc), svc, len(acct), acct,
            byref(length), byref(data), byref(item))
        return _signed(st), item, length, data
    st = sec.SecKeychainFindGenericPassword(
        None, len(svc), svc, len(acct), acct, None, None, byref(item))
    return _signed(st), item, None, None


def _empty_access():
    """An access object trusting NO application => every read needs a human."""
    desc = cf.CFStringCreateWithCString(None, b"cp-keyring", KCF_UTF8)
    empty = cf.CFArrayCreate(None, None, 0, None)
    access = c_void_p()
    st = _signed(sec.SecAccessCreate(desc, empty, byref(access)))
    if st != 0:
        return None, st
    return access, 0


def _create_locked(service, value):
    """Create a generic-password item whose ACL trusts no application.

    Creating the item and setting its ACL in one call is deliberate: doing it in
    two steps reads to macOS as *modifying* an existing item and prompts for
    authorization (measured: OSStatus -128), which would make enrollment
    interactive for no security gain.
    """
    access, ast = _empty_access()
    if access is None:
        return ast if ast != 0 else -1
    svc = service.encode()
    acct = ACCOUNT.encode()
    svc_buf = ctypes.create_string_buffer(svc)
    acct_buf = ctypes.create_string_buffer(acct)
    attrs = (SecKeychainAttribute * 2)()
    attrs[0] = SecKeychainAttribute(ATTR_SERVICE, len(svc),
                                    ctypes.cast(svc_buf, c_void_p))
    attrs[1] = SecKeychainAttribute(ATTR_ACCOUNT, len(acct),
                                    ctypes.cast(acct_buf, c_void_p))
    attr_list = SecKeychainAttributeList(2, attrs)
    new_item = c_void_p()
    return _signed(sec.SecKeychainItemCreateFromContent(
        CLASS_GENERIC_PASSWORD, byref(attr_list), len(value), value,
        None, access, byref(new_item)))


def cmd_add(service):
    value = sys.stdin.buffer.read()
    if value.endswith(b"\n"):
        value = value[:-1]
    return _add_value(service, value)


def _add_value(service, value):
    if not value:
        sys.stderr.write("keychain: refusing to store an empty value for %s\n" % service)
        return 1
    st, item, _, _ = _find(service, want_password=False)
    if st == 0:
        # Replace = delete then re-create. If the delete fails we must STOP: a
        # second item under the same service/account would leave lookups
        # resolving to whichever the keychain returns first, which may be the
        # stale, ungated one — while enrollment reported success.
        dst = _signed(sec.SecKeychainItemDelete(item))
        if dst != 0:
            sys.stderr.write("keychain: could not remove the existing %s (OSStatus %d); "
                             "refusing to create a duplicate\n" % (service, dst))
            return 3
    st = _create_locked(service, value)
    if st != 0:
        sys.stderr.write("keychain: create failed for %s (OSStatus %d)\n" % (service, st))
        return 3
    # Verify what we just created is actually gated, and that nothing else is
    # left under the same name. Enrollment that reports success on an ungated
    # item is worse than enrollment that fails.
    if service != REFERENCE_SERVICE:
        reference = _reference_shape()
        if reference is None or _shape(_acl_entries(service)) != reference:
            sys.stderr.write("keychain: %s was created but its access control does "
                             "not match a freshly locked item — removing it rather "
                             "than reporting a gate that may not exist\n" % service)
            vst, vitem, _, _ = _find(service, want_password=False)
            if vst == 0:
                sec.SecKeychainItemDelete(vitem)
            return 3
        dup_st, dup_item, _, _ = _find(service, want_password=False)
        if dup_st != 0:
            sys.stderr.write("keychain: %s does not resolve after creation\n" % service)
            return 3
    return 0


HUD_SOURCE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "keyring-hud.swift")
DEFAULT_CACHE_DIR = os.path.join(os.path.expanduser("~"), ".cache", "cp-keyring")
DEFAULT_SWIFTC = "/usr/bin/swiftc"

ATTRIBUTION_BUDGET_SECS = 1.5
LOCK_TIMEOUT_SECS = 120.0
HUD_READY_TIMEOUT_SECS = 1.0

PASEO_MAX_BYTES = 64 * 1024
OMP_MAX_BYTES = 4 * 1024
CLAUDE_HEAD_BYTES = 64 * 1024
CLAUDE_TAIL_BYTES = 256 * 1024
CLAUDE_SMALL_FILE_BYTES = 2 * 1024 * 1024

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9._-]+$")
_SCRIPT_FILE_RE = re.compile(
    r"^[A-Za-z0-9._-]+\.(?:mjs|cjs|js|ts|mts|py|sh|zsh|bash|rb|pl|swift)$"
)
_INLINE_CODE_FLAGS = frozenset({"-c", "-e", "--eval", "-lc", "-p", "--print"})
_ALLOWLISTED_FLAGS = frozenset({
    "--unread", "--latest", "--body", "--mark-read", "--dry-run", "--check",
    "--verify", "--status", "--list", "--all", "--force", "--verbose",
    "--quiet", "--json", "--help", "-h", "--override", "--prod", "--test",
    "--apply", "--plan", "--strict", "--watch", "--fix", "--no-verify",
    "-c", "-e",
})
_WRAPPER_EXES = frozenset({"env", "sudo", "nohup", "timeout", "time", "nice"})
_HUD_PAYLOAD_FIELDS = (
    "key", "is_approval", "title", "harness", "model", "session", "reason",
    "branch", "repo", "worktree", "cwd", "caller", "ancestry", "agent_tty",
    "time", "pid", "ppid",
)


def _clean(text, limit=200):
    """One log line per request, always. Strip control characters and neutralise
    the `|` field separator so caller-supplied strings cannot forge log records
    or extra fields."""
    text = "".join(" " if ord(c) < 32 or ord(c) == 127 else c for c in str(text))
    return text.replace("|", "/")[:limit].strip()


def _remaining(deadline, cap=0.8):
    rem = deadline - time.monotonic()
    if rem <= 0.02:
        return 0.0
    return min(cap, rem)


def _run_bounded(cmd, deadline, cap=0.8):
    timeout = _remaining(deadline, cap=cap)
    if timeout <= 0.0:
        return ""
    try:
        out = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
            close_fds=True,
        )
        return out.stdout.decode("utf-8", "replace").strip()
    except Exception:
        return ""


def _safe_read_file(path, allowed_root, max_bytes, *, strict_limit=False,
                    read_tail=False, tail_bytes=0, deadline=None):
    """Read a local metadata file safely within `allowed_root`.

    Enforces:
    - NUL-byte rejection
    - realpath + commonpath containment strictly below `allowed_root`
    - zero symlink components beneath `allowed_root` plus O_NOFOLLOW on open
    - O_NONBLOCK so a FIFO/named pipe cannot hang open()
    - S_ISREG check on the opened fd plus dev/ino verification against realpath
    - hard byte cap (never loads unbounded files into memory)
    """
    if not path or not allowed_root:
        return None
    if "\x00" in path or "\x00" in allowed_root:
        return None
    if deadline is not None and time.monotonic() >= deadline:
        return None
    try:
        real_root = os.path.realpath(os.path.expanduser(allowed_root))
        if not os.path.isdir(real_root):
            return None
        expanded = os.path.expanduser(path)
        real_path = os.path.realpath(expanded)
        if os.path.commonpath([real_root, real_path]) != real_root or real_path == real_root:
            return None
        # Reject symlinked subdirectories inside allowed_root as well.
        abs_expanded = os.path.abspath(expanded)
        abs_root = os.path.abspath(os.path.expanduser(allowed_root))
        rel = None
        if os.path.commonpath([abs_root, abs_expanded]) == abs_root and abs_expanded != abs_root:
            rel = os.path.relpath(abs_expanded, abs_root)
        elif os.path.commonpath([real_root, abs_expanded]) == real_root and abs_expanded != real_root:
            rel = os.path.relpath(abs_expanded, real_root)
        if rel is None or rel.startswith(".."):
            return None
        cur = real_root
        for part in rel.split(os.sep):
            if part in ("", "."):
                continue
            if part == "..":
                return None
            cur = os.path.join(cur, part)
            if os.path.islink(cur):
                return None
        flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0)
        fd = os.open(cur, flags)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return None
        rst = os.stat(real_path)
        if (st.st_dev, st.st_ino) != (rst.st_dev, rst.st_ino):
            return None
        if strict_limit and st.st_size > max_bytes:
            return None
        if read_tail and st.st_size > max_bytes and tail_bytes > 0:
            head = _read_fd_exact(fd, min(CLAUDE_HEAD_BYTES, max_bytes), deadline)
            os.lseek(fd, max(0, st.st_size - tail_bytes), os.SEEK_SET)
            tail = _read_fd_exact(fd, tail_bytes, deadline)
            return head + b"\n" + tail
        limit = max_bytes + 1 if strict_limit else max_bytes
        data = _read_fd_exact(fd, limit, deadline)
        if strict_limit and len(data) > max_bytes:
            return None
        return data
    except OSError:
        return None
    finally:
        try:
            os.close(fd)
        except OSError:
            pass


def _read_fd_exact(fd, limit, deadline=None):
    chunks = []
    remaining = limit
    while remaining > 0:
        if deadline is not None and time.monotonic() >= deadline:
            break
        chunk = os.read(fd, min(16384, remaining))
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def _ps_snapshot(deadline):
    """Single-pass process table: {pid: (ppid, tty, args)}."""
    raw = _run_bounded(["ps", "-axo", "pid=,ppid=,tty=,args="], deadline, cap=0.7)
    table = {}
    for line in raw.splitlines():
        parts = line.strip().split(None, 3)
        if len(parts) < 4:
            continue
        try:
            pid = int(parts[0])
            ppid = int(parts[1])
        except ValueError:
            continue
        table[pid] = (ppid, parts[2], parts[3])
    return table


def _exe_label(args_str):
    """Extract a concise, human-readable executable/harness label from ps args."""
    s = (args_str or "").strip()
    if not s:
        return ""
    if s.startswith("Paseo Daemon"):
        return "Paseo Daemon"
    if s.startswith("Paseo Supervisor"):
        return "Paseo Supervisor"
    if ".app/Contents/MacOS/" in s:
        after = s.split(".app/Contents/MacOS/", 1)[1]
        # Stop at first flag token if present, preserving app names with spaces.
        app_name = re.split(r"\s+--?", after, maxsplit=1)[0].strip()
        if "/" in app_name:
            app_name = app_name.split("/", 1)[0]
        if app_name:
            if app_name.lower() == "ghostty":
                return "Ghostty"
            return app_name
    try:
        tokens = shlex.split(s)
    except ValueError:
        tokens = s.split()
    if not tokens:
        return ""
    idx = 0
    while idx < len(tokens):
        base = os.path.basename(tokens[idx]).lstrip("-")
        if base in _WRAPPER_EXES:
            idx += 1
            while idx < len(tokens) and ("=" in tokens[idx] or tokens[idx].startswith("-")):
                idx += 1
            continue
        break
    if idx >= len(tokens):
        idx = 0
    base = os.path.basename(tokens[idx]).lstrip("-")
    if base in ("bun", "node") and idx + 1 < len(tokens):
        nxt = tokens[idx + 1]
        nxt_base = os.path.basename(nxt)
        if nxt_base == "omp" or "pi-coding-agent" in nxt:
            return "omp"
        if "codex" in nxt:
            return "codex"
        if "claude" in nxt:
            return "claude"
        if "gemini" in nxt:
            return "gemini"
    low = base.lower()
    if low == "ghostty":
        return "Ghostty"
    if low.startswith("python"):
        return "python"
    return base


def _sanitize_caller(args_str):
    """Sanitized operation label: executable basename + script filename +
    allowlisted non-value flag names ONLY. Never emits arbitrary argv values,
    KEY=VAL assignments, or inline script bodies (P1754 Invariant #4)."""
    s = (args_str or "").strip()
    if not s:
        return "?"
    if "shell-snapshots" in s:
        return "Claude Code shell command"
    try:
        tokens = shlex.split(s)
    except ValueError:
        tokens = s.split()
    if not tokens:
        return "?"

    idx = 0
    while idx < len(tokens):
        base = os.path.basename(tokens[idx]).lstrip("-")
        if base in _WRAPPER_EXES:
            idx += 1
            while idx < len(tokens) and ("=" in tokens[idx] or tokens[idx].startswith("-")):
                idx += 1
            continue
        break
    if idx >= len(tokens):
        return "?"

    exe = os.path.basename(tokens[idx]).lstrip("-")
    if not exe:
        return "?"

    script = ""
    flags = []
    rest = tokens[idx + 1:]
    for tok in rest:
        if tok in _INLINE_CODE_FLAGS:
            if tok in _ALLOWLISTED_FLAGS:
                flags.append(tok)
            # Stop immediately so inline script bodies are never inspected or emitted.
            break
        if tok.startswith("-"):
            if "=" not in tok and tok in _ALLOWLISTED_FLAGS and tok not in flags:
                flags.append(tok)
            continue
        if "=" in tok:
            continue
        if not script:
            base = os.path.basename(tok)
            if _SCRIPT_FILE_RE.match(base):
                script = base
    parts = [exe]
    if script:
        parts.append(script)
    parts.extend(flags[:4])
    return " ".join(parts)


def _walk_ancestry(ps_table, start_pid, max_hops=12):
    """Walk up to `max_hops` ancestors in memory from one `ps` snapshot."""
    chain = []
    agent_tty = None
    parent_args = ""
    pid = start_pid
    seen = set()
    for hop in range(max_hops):
        if pid in seen or pid not in ps_table:
            break
        seen.add(pid)
        ppid, tty, args = ps_table[pid]
        if hop == 0:
            parent_args = args
        if agent_tty is None and tty not in ("??", "-", "?") and tty.startswith("ttys"):
            agent_tty = tty
        label = _exe_label(args)
        if label and (not chain or chain[-1] != label):
            chain.append(label)
        if ppid <= 1:
            break
        pid = ppid
    ancestry = " ← ".join(chain[:6]) if chain else "?"
    return ancestry, agent_tty, parent_args, chain


def _paseo_metadata(agent_id, home, deadline):
    """Read Paseo agent metadata strictly from ~/.paseo/agents/*/<id>.json.
    NEVER executes PASEO_CLI or any caller-controlled binary (P1754)."""
    if not agent_id or not _SAFE_ID_RE.match(agent_id):
        return {}
    agents_root = os.path.join(home, ".paseo", "agents")
    if not os.path.isdir(agents_root) or os.path.islink(agents_root):
        return {}
    try:
        workspaces = os.listdir(agents_root)
    except OSError:
        return {}
    candidates = []
    for ws in workspaces:
        if not ws or ws in (".", "..") or "/" in ws:
            continue
        ws_dir = os.path.join(agents_root, ws)
        if os.path.islink(ws_dir) or not os.path.isdir(ws_dir):
            continue
        cand = os.path.join(ws_dir, agent_id + ".json")
        try:
            st = os.lstat(cand)
            if stat.S_ISREG(st.st_mode):
                candidates.append((st.st_mtime, cand))
        except OSError:
            continue
    candidates.sort(key=lambda item: item[0], reverse=True)
    for _, cand in candidates[:3]:
        raw = _safe_read_file(
            cand, agents_root, PASEO_MAX_BYTES, strict_limit=True, deadline=deadline
        )
        if not raw:
            continue
        try:
            data = json.loads(raw.decode("utf-8", "replace"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        title = data.get("title") if isinstance(data.get("title"), str) else ""
        provider = data.get("provider") if isinstance(data.get("provider"), str) else ""
        cfg = data.get("config") if isinstance(data.get("config"), dict) else {}
        model = cfg.get("model") if isinstance(cfg.get("model"), str) else ""
        return {
            "title": title.strip(),
            "provider": provider.strip(),
            "model": model.strip(),
            "harness": ("paseo/" + provider.strip()) if provider.strip() else "paseo",
            "session": agent_id[:8],
        }
    return {}


def _omp_metadata(session_file, home, deadline):
    """Read standalone omp session header (≤4 KB) strictly under ~/.omp/agent/sessions/."""
    if not session_file:
        return {}
    sessions_root = os.path.join(home, ".omp", "agent", "sessions")
    raw = _safe_read_file(
        session_file, sessions_root, OMP_MAX_BYTES, strict_limit=False, deadline=deadline
    )
    if not raw:
        return {}
    title = ""
    model = ""
    session_id = ""
    for line in raw.decode("utf-8", "replace").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
        except Exception:
            continue
        if not isinstance(rec, dict):
            continue
        rtype = rec.get("type")
        if rtype == "title" and isinstance(rec.get("title"), str) and rec["title"].strip():
            title = rec["title"].strip()
        elif rtype == "session" and isinstance(rec.get("id"), str) and not session_id:
            session_id = rec["id"].strip()
        elif rtype == "model_change" and not model:
            m = rec.get("modelId") or rec.get("model") or ""
            if isinstance(m, str) and m.strip():
                model = m.strip()
    return {
        "title": title,
        "model": model,
        "harness": "omp",
        "session": session_id[:8] if session_id else "",
    }


def _claude_metadata(session_id, home, deadline):
    """Read Claude Code session title strictly under ~/.claude/projects/."""
    if not session_id or not _SAFE_ID_RE.match(session_id):
        return {}
    projects_root = os.path.join(home, ".claude", "projects")
    if not os.path.isdir(projects_root) or os.path.islink(projects_root):
        return {}
    try:
        dirs = os.listdir(projects_root)
    except OSError:
        return {}
    candidates = []
    for d in dirs:
        if not d or d in (".", "..") or "/" in d:
            continue
        pdir = os.path.join(projects_root, d)
        if os.path.islink(pdir) or not os.path.isdir(pdir):
            continue
        cand = os.path.join(pdir, session_id + ".jsonl")
        try:
            st = os.lstat(cand)
            if stat.S_ISREG(st.st_mode):
                candidates.append((st.st_mtime, cand))
        except OSError:
            continue
    candidates.sort(key=lambda item: item[0], reverse=True)
    for _, cand in candidates[:1]:
        raw = _safe_read_file(
            cand,
            projects_root,
            CLAUDE_SMALL_FILE_BYTES,
            strict_limit=False,
            read_tail=True,
            tail_bytes=CLAUDE_TAIL_BYTES,
            deadline=deadline,
        )
        if not raw:
            continue
        custom = ""
        ai = ""
        for line in raw.splitlines():
            if b'"custom-title"' not in line and b'"ai-title"' not in line:
                continue
            try:
                rec = json.loads(line)
            except Exception:
                continue
            if not isinstance(rec, dict):
                continue
            if rec.get("type") == "custom-title" and isinstance(rec.get("customTitle"), str):
                custom = rec["customTitle"] or custom
            elif rec.get("type") == "ai-title" and isinstance(rec.get("aiTitle"), str):
                ai = rec["aiTitle"] or ai
        return {
            "title": (custom or ai).strip(),
            "harness": "claude-code",
            "session": session_id[:8],
        }
    return {}


def _session_title(session_id, _home=None):
    """Backward-compatible wrapper around `_claude_metadata`."""
    home = _home if _home is not None else os.path.expanduser("~")
    deadline = time.monotonic() + ATTRIBUTION_BUDGET_SECS
    return _claude_metadata(session_id, home, deadline).get("title", "")


def _infer_harness_from_ancestry(chain, agent_tty, env):
    joined = " ".join(chain).lower()
    if "paseo" in joined:
        for sub in ("omp", "claude", "codex", "gemini"):
            if sub in joined:
                return "paseo/" + sub
        return "paseo"
    if "omp" in joined:
        return "omp"
    if "claude" in joined:
        return "claude-code"
    if "codex" in joined or env.get("CODEX_THREAD_ID"):
        return "codex"
    if "gemini" in joined or env.get("GEMINI_CLI"):
        return "gemini"
    if agent_tty:
        term_prog = (env.get("TERM_PROGRAM") or "").strip().lower()
        if term_prog:
            return term_prog
        for label in chain:
            if label.lower() in ("ghostty", "iterm2", "terminal", "tmux", "wezterm", "kitty"):
                return label.lower()
        return "terminal"
    return "shell"


def _repo_and_log_info(cwd, deadline):
    """Fetch branch, repo name, worktree slot, and request-log path in one git call."""
    out = _run_bounded(
        ["git", "rev-parse", "--abbrev-ref", "HEAD",
         "--path-format=absolute", "--git-common-dir"],
        deadline,
        cap=0.5,
    )
    lines = [l.strip() for l in out.splitlines() if l.strip()]
    branch = lines[0] if len(lines) >= 1 else "?"
    common_dir = lines[1] if len(lines) >= 2 else ""
    repo = os.path.basename(os.path.dirname(common_dir)) if common_dir else os.path.basename(cwd.rstrip(os.sep))
    wt_match = re.search(r"/worktrees/(w\d+)(?:/|$)", cwd)
    worktree = wt_match.group(1) if wt_match else ""
    log_path = (
        os.path.join(os.path.dirname(common_dir), ".private", "logs", "keyring-requests.log")
        if common_dir else None
    )
    return branch, repo, worktree, log_path


def _request_context(service, reason, *, _env=None, _home=None, _ps_table=None,
                     _cwd=None, _branch=None, _repo=None, _worktree=None,
                     _log_file=None, _budget_secs=None, _ppid=None):
    """Who is asking, from where, and why — everything except the value itself.

    Bounded within ATTRIBUTION_BUDGET_SECS (1.5s), harness-agnostic, and free
    of caller-controlled subprocess execution (P1754).
    """
    budget = ATTRIBUTION_BUDGET_SECS if _budget_secs is None else float(_budget_secs)
    deadline = time.monotonic() + max(0.05, budget)
    env = os.environ if _env is None else _env
    home = os.path.expanduser("~") if _home is None else _home
    cwd = os.getcwd() if _cwd is None else _cwd
    ppid = os.getppid() if _ppid is None else _ppid

    ps_table = _ps_snapshot(deadline) if _ps_table is None else _ps_table
    ancestry, agent_tty, parent_args, chain = _walk_ancestry(ps_table, ppid)

    if _branch is None or _repo is None or _worktree is None:
        g_branch, g_repo, g_worktree, g_log = _repo_and_log_info(cwd, deadline)
        branch = g_branch if _branch is None else _branch
        repo = g_repo if _repo is None else _repo
        worktree = g_worktree if _worktree is None else _worktree
        resolved_log = g_log if _log_file is None else _log_file
    else:
        branch = _branch
        repo = _repo
        worktree = _worktree
        resolved_log = _log_file

    title = ""
    harness = ""
    model = ""
    session = ""

    paseo_id = env.get("PASEO_AGENT_ID", "")
    if paseo_id:
        meta = _paseo_metadata(paseo_id, home, deadline)
        if meta:
            title = meta.get("title", "")
            harness = meta.get("harness", "")
            model = meta.get("model", "")
            session = meta.get("session", "")
        elif _SAFE_ID_RE.match(paseo_id):
            harness = "paseo"
            session = paseo_id[:8]

    omp_file = env.get("PI_SESSION_FILE", "")
    if omp_file and (not title or not harness or not model):
        meta = _omp_metadata(omp_file, home, deadline)
        if meta:
            if not title and meta.get("title"):
                title = meta["title"]
            if not model and meta.get("model"):
                model = meta["model"]
            if not harness:
                harness = meta.get("harness", "omp")
            if not session:
                session = meta.get("session") or env.get("PI_SESSION_ID", "")[:8]
        elif not harness:
            harness = "omp"

    claude_sid = env.get("CLAUDE_CODE_SESSION_ID", "")
    if claude_sid and (not title or not harness):
        meta = _claude_metadata(claude_sid, home, deadline)
        if meta:
            if not title and meta.get("title"):
                title = meta["title"]
            if not harness:
                harness = meta.get("harness", "claude-code")
            if not session:
                session = meta.get("session", "")
        elif _SAFE_ID_RE.match(claude_sid):
            if not harness:
                harness = "claude-code"
            if not session:
                session = claude_sid[:8]

    if not harness:
        harness = _infer_harness_from_ancestry(chain, agent_tty, env)

    if not session:
        suffix = agent_tty or (branch if branch and branch != "?" else str(ppid))
        session = "%s · %s" % (harness, suffix)

    key_name = service[len("cp.keyring."):] if service.startswith("cp.keyring.") else service
    claimed_reason = reason or env.get("KEYRING_REASON", "") or "(no reason given)"
    tty_val = agent_tty or env.get("TERM_SESSION_ID", "?")

    return {
        "title": _clean(title, 80),
        "harness": _clean(harness, 40),
        "model": _clean(model, 64),
        "agent_tty": _clean(agent_tty or "", 32),
        "time": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "key": _clean(key_name, 80),
        "is_approval": service == APPROVAL_SERVICE,
        "reason": _clean(claimed_reason, 200),
        "session": _clean(session, 32),
        "branch": _clean(branch or "?", 80),
        "repo": _clean(repo or "", 64),
        "worktree": _clean(worktree or "", 16),
        "cwd": _clean(cwd, 200),
        "caller": _clean(_sanitize_caller(parent_args), 160),
        "ancestry": _clean(ancestry, 160),
        "pid": os.getpid(),
        "ppid": ppid,
        "tty": _clean(tty_val, 40),
        "_log_path": resolved_log,
    }


def _ring_tab(tty):
    """Ring the bell on the requesting tab. Ghostty (default bell-features) puts a
    bell in that tab's title and requests window attention (P1330)."""
    if not tty or not tty.startswith("ttys") or "/" in tty or ".." in tty:
        return
    try:
        fd = os.open("/dev/" + tty, os.O_WRONLY | os.O_NOCTTY | os.O_NONBLOCK)
        try:
            os.write(fd, b"\a")
        finally:
            os.close(fd)
    except Exception:
        pass


def _log_path():
    """The request log lives in the gitignored half, resolved through git's
    common directory so it is the same file from a worktree or the main repo."""
    try:
        common = subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=1.0,
            close_fds=True,
        ).stdout.decode().strip()
        if common:
            return os.path.join(os.path.dirname(common), ".private", "logs",
                                "keyring-requests.log")
    except Exception:
        pass
    return None


def _announce_stderr_and_log(ctx, log_path=None):
    """Write request log line and stderr banner BEFORE pre-flight check.
    Never fails the read."""
    line = (
        "%(time)s | key=%(key)s | session=%(session)s | branch=%(branch)s | "
        "reason=%(reason)s | title=%(title)s | caller=%(caller)s | cwd=%(cwd)s | "
        "pid=%(pid)s ppid=%(ppid)s | tty=%(tty)s | agent_tty=%(agent_tty)s | "
        "harness=%(harness)s | model=%(model)s | ancestry=%(ancestry)s" % ctx
    )
    path = log_path if log_path is not None else (ctx.get("_log_path") or _log_path())
    if path:
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "a") as fh:
                fh.write(line + "\n")
        except Exception:
            pass

    who_parts = [p for p in (ctx.get("harness"), ctx.get("model"), ctx.get("title")) if p]
    who = " · ".join(who_parts) if who_parts else ctx.get("session", "?")
    where_parts = [p for p in (
        ("%s (%s)" % (ctx["repo"], ctx["worktree"])) if ctx.get("repo") and ctx.get("worktree") else ctx.get("repo"),
        ctx.get("branch"),
    ) if p and p != "?"]
    where = " · ".join(where_parts) if where_parts else ctx.get("branch", "?")
    what = "key " + ctx["key"]

    try:
        sys.stderr.write(
            "\nkeyring: a macOS dialog saying \"python wants to use your confidential "
            "information\" is about to appear.\n"
            "  what     : %s\n"
            "  why      : %s\n"
            "  who      : %s%s\n"
            "  where    : %s\n"
            "  caller   : %s\n"
            "  ancestry : %s\n"
            "  -> Allow (never Always Allow) only if this matches.\n\n"
            % (
                what,
                ctx["reason"],
                who,
                (" · tab " + ctx["agent_tty"] + " (bell)") if ctx.get("agent_tty") else "",
                where,
                ctx.get("caller", "?"),
                ctx.get("ancestry", "?"),
            )
        )
        sys.stderr.flush()
    except Exception:
        pass


def _osa_str(value):
    """Quote a Python string as an AppleScript literal."""
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n") + '"'


def _send_osascript_notification(ctx):
    """Fallback notification when the pre-built HUD is unavailable."""
    who_parts = [p for p in (ctx.get("harness"), ctx.get("title")) if p]
    who = " · ".join(who_parts) if who_parts else ctx.get("session", "?")
    title = ("🔑 " + who)[:90]
    subtitle = "wants key " + ctx["key"]
    body = "%s\n%s · branch %s" % (ctx["reason"], ctx.get("caller", "?"), ctx["branch"])
    script = (
        "display notification %s with title %s subtitle %s"
        % (_osa_str(body), _osa_str(title), _osa_str(subtitle))
    )
    try:
        subprocess.Popen(
            ["osascript", "-e", script],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )
    except Exception:
        pass


def _ensure_cache_dir(cache_dir):
    """Ensure ~/.cache/cp-keyring exists with 0700, owned by uid, not a symlink."""
    try:
        parent = os.path.dirname(cache_dir)
        if parent:
            os.makedirs(parent, exist_ok=True)
        try:
            os.mkdir(cache_dir, 0o700)
        except FileExistsError:
            pass
        st = os.lstat(cache_dir)
        if not stat.S_ISDIR(st.st_mode):
            return None
        if st.st_uid != os.getuid():
            return None
        if (st.st_mode & 0o077) != 0:
            os.chmod(cache_dir, 0o700)
            st = os.lstat(cache_dir)
            if not stat.S_ISDIR(st.st_mode) or (st.st_mode & 0o077) != 0:
                return None
        return cache_dir
    except OSError:
        return None


def _acquire_prompt_lock(cache_dir, timeout_secs=LOCK_TIMEOUT_SECS):
    """Acquire exclusive BSD flock(2) on <cache_dir>/prompt.lock.

    Returns (fd, 'locked') on success, (None, 'timeout') on bounded timeout,
    or (None, 'unavailable') if the lock directory/file cannot be verified.
    Never unlinks the lockfile inode while held.
    """
    verified_dir = _ensure_cache_dir(cache_dir)
    if not verified_dir:
        return None, "unavailable"
    lock_path = os.path.join(verified_dir, "prompt.lock")
    flags = os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(lock_path, flags, 0o600)
    except OSError:
        return None, "unavailable"
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            os.close(fd)
            return None, "unavailable"
        deadline = time.monotonic() + max(0.0, float(timeout_secs))
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return fd, "locked"
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    os.close(fd)
                    return None, "timeout"
                time.sleep(0.05)
    except OSError:
        try:
            os.close(fd)
        except OSError:
            pass
        return None, "unavailable"


def _release_prompt_lock(fd):
    if fd is None:
        return
    try:
        fcntl.flock(fd, fcntl.LOCK_UN)
    except OSError:
        pass
    try:
        os.close(fd)
    except OSError:
        pass


def _hud_source_sha256(source_path=HUD_SOURCE_PATH):
    try:
        with open(source_path, "rb") as fh:
            return hashlib.sha256(fh.read()).hexdigest()
    except OSError:
        return None


def _hud_binary_ready(cache_dir, source_path=HUD_SOURCE_PATH, bin_override=None):
    """Check whether the cached HUD binary exists, has safe ownership/mode,
    and matches the SHA-256 of the Swift source. Never invokes swiftc."""
    expected_hash = _hud_source_sha256(source_path)
    if not expected_hash:
        return None, "missing_source"
    if bin_override is not None:
        bin_path = bin_override
        hash_path = bin_override + ".sha256"
    else:
        verified_dir = _ensure_cache_dir(cache_dir)
        if not verified_dir:
            return None, "unsafe_cache_dir"
        bin_path = os.path.join(verified_dir, "hud")
        hash_path = os.path.join(verified_dir, "hud.sha256")
    try:
        st = os.lstat(bin_path)
    except OSError:
        return None, "missing_binary"
    if not stat.S_ISREG(st.st_mode):
        return None, "not_regular"
    if st.st_uid != os.getuid():
        return None, "wrong_owner"
    if (st.st_mode & 0o022) != 0 or (st.st_mode & 0o100) == 0:
        return None, "bad_mode"
    try:
        flags = os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
        hfd = os.open(hash_path, flags)
        try:
            hst = os.fstat(hfd)
            if not stat.S_ISREG(hst.st_mode) or hst.st_uid != os.getuid():
                return None, "bad_hash_file"
            stored_hash = os.read(hfd, 128).decode("ascii", "replace").strip()
        finally:
            os.close(hfd)
    except OSError:
        return None, "missing_hash"
    if stored_hash != expected_hash:
        return None, "stale_hash"
    return bin_path, "ok"


def _hud_payload_json(ctx):
    """Build strictly non-secret JSON payload for the HUD."""
    payload = {k: ctx.get(k) for k in _HUD_PAYLOAD_FIELDS if k in ctx}
    return (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")


def _stop_hud(proc):
    """Close stdin, signal SIGTERM, and reap the HUD process cleanly."""
    if proc is None:
        return
    for stream in (proc.stdin, proc.stdout):
        if stream is not None:
            try:
                stream.close()
            except Exception:
                pass
    if proc.poll() is None:
        try:
            proc.terminate()
        except OSError:
            pass
        try:
            proc.wait(timeout=1.0)
        except subprocess.TimeoutExpired:
            try:
                proc.kill()
            except OSError:
                pass
            try:
                proc.wait(timeout=2.0)
            except subprocess.TimeoutExpired:
                pass
    else:
        try:
            proc.wait(timeout=0.1)
        except Exception:
            pass


def _start_hud(ctx, *, cache_dir=DEFAULT_CACHE_DIR, source_path=HUD_SOURCE_PATH,
               ready_timeout=HUD_READY_TIMEOUT_SECS, bin_override=None):
    """Spawn pre-built HUD with close_fds=True and wait ≤1s for READY\\n.
    Returns the live Popen on success, or None after printing a stderr hint."""
    bin_path, status = _hud_binary_ready(
        cache_dir, source_path=source_path, bin_override=bin_override
    )
    if status != "ok" or not bin_path:
        try:
            sys.stderr.write(
                "keyring: context HUD unavailable (%s) — run ./scripts/keyring.sh hud-build\n"
                % status
            )
            sys.stderr.flush()
        except Exception:
            pass
        return None
    try:
        proc = subprocess.Popen(
            [bin_path],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )
    except OSError:
        try:
            sys.stderr.write(
                "keyring: context HUD failed to launch — run ./scripts/keyring.sh hud-build\n"
            )
            sys.stderr.flush()
        except Exception:
            pass
        return None

    try:
        proc.stdin.write(_hud_payload_json(ctx))
        proc.stdin.flush()
        deadline = time.monotonic() + max(0.05, float(ready_timeout))
        buf = b""
        stdout_fd = proc.stdout.fileno()
        while True:
            rem = deadline - time.monotonic()
            if rem <= 0:
                break
            ready, _, _ = select.select([stdout_fd], [], [], rem)
            if not ready:
                break
            chunk = os.read(stdout_fd, 64)
            if not chunk:
                break
            buf += chunk
            if b"READY\n" in buf:
                return proc
            if len(buf) > 256:
                break
    except Exception:
        pass

    _stop_hud(proc)
    try:
        sys.stderr.write(
            "keyring: context HUD did not become ready — falling back to notification "
            "(run ./scripts/keyring.sh hud-build)\n"
        )
        sys.stderr.flush()
    except Exception:
        pass
    return None


def cmd_hud_build(force=False, *, _cache_dir=None, _source_path=None, _compiler=None):
    """Idempotently compile keyring-hud.swift into ~/.cache/cp-keyring/hud."""
    cache_dir = DEFAULT_CACHE_DIR if _cache_dir is None else _cache_dir
    source_path = HUD_SOURCE_PATH if _source_path is None else _source_path
    compiler = DEFAULT_SWIFTC if _compiler is None else _compiler

    source_hash = _hud_source_sha256(source_path)
    if not source_hash:
        sys.stderr.write("keyring: HUD source missing: %s\n" % source_path)
        return 1
    verified_dir = _ensure_cache_dir(cache_dir)
    if not verified_dir:
        sys.stderr.write("keyring: cannot prepare safe cache dir: %s\n" % cache_dir)
        return 1

    bin_path = os.path.join(verified_dir, "hud")
    hash_path = os.path.join(verified_dir, "hud.sha256")
    if not force:
        existing, status = _hud_binary_ready(verified_dir, source_path=source_path)
        if status == "ok" and existing:
            sys.stdout.write("keyring: HUD is up to date (%s)\n" % bin_path)
            return 0

    tmp_bin = None
    tmp_hash = None
    try:
        fd_bin, tmp_bin = tempfile.mkstemp(prefix=".hud.tmp.", dir=verified_dir)
        os.close(fd_bin)
        res = subprocess.run(
            [compiler, "-O", "-framework", "AppKit", "-o", tmp_bin, source_path],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            close_fds=True,
        )
        if res.returncode != 0:
            err = res.stderr.decode("utf-8", "replace").strip()
            sys.stderr.write("keyring: HUD compile failed (exit %d)%s\n" % (
                res.returncode, (":\n" + err) if err else ""
            ))
            return 1
        os.chmod(tmp_bin, 0o700)
        fd_hash, tmp_hash = tempfile.mkstemp(prefix=".hud.sha256.tmp.", dir=verified_dir)
        with os.fdopen(fd_hash, "w", encoding="ascii") as hfh:
            hfh.write(source_hash + "\n")
        os.chmod(tmp_hash, 0o600)
        os.replace(tmp_bin, bin_path)
        tmp_bin = None
        os.replace(tmp_hash, hash_path)
        tmp_hash = None
        sys.stdout.write("keyring: built HUD (%s)\n" % bin_path)
        return 0
    except OSError as exc:
        sys.stderr.write("keyring: HUD compile failed: %s\n" % exc)
        return 1
    finally:
        for leftover in (tmp_bin, tmp_hash):
            if leftover and os.path.exists(leftover):
                try:
                    os.unlink(leftover)
                except OSError:
                    pass


def _serialized_lookup(service, reason, *, _lookup=None, _cache_dir=None,
                       _lock_timeout=None, _hud_source=None, _hud_ready_timeout=None,
                       _hud_bin=None, _notify_fn=None, _ring_fn=None, _log_file=None,
                       _ctx_override=None):
    """Shared P1754 attribution + pre-flight + flock + HUD lifecycle for
    `cmd_get` and `cmd_approval_get`."""
    lookup = _find if _lookup is None else _lookup
    cache_dir = DEFAULT_CACHE_DIR if _cache_dir is None else _cache_dir
    lock_timeout = LOCK_TIMEOUT_SECS if _lock_timeout is None else _lock_timeout
    hud_source = HUD_SOURCE_PATH if _hud_source is None else _hud_source
    hud_ready_timeout = HUD_READY_TIMEOUT_SECS if _hud_ready_timeout is None else _hud_ready_timeout
    notify_fn = _send_osascript_notification if _notify_fn is None else _notify_fn
    ring_fn = _ring_tab if _ring_fn is None else _ring_fn

    ctx = None
    try:
        ctx = _ctx_override if _ctx_override is not None else _request_context(
            service, reason, _log_file=_log_file
        )
        _announce_stderr_and_log(ctx, log_path=_log_file)
    except Exception:
        # Never let attribution block the read it is describing.
        pass

    # Pre-flight existence check (never decrypts, never prompts): avoid
    # acquiring the lock or flashing the HUD for unenrolled/nonexistent keys.
    pre_st, _, _, _ = lookup(service, want_password=False)
    if pre_st == ERR_ITEM_NOT_FOUND:
        return ERR_ITEM_NOT_FOUND, None, None, None

    lock_fd, lock_status = _acquire_prompt_lock(cache_dir, timeout_secs=lock_timeout)
    if lock_status != "locked":
        try:
            if lock_status == "timeout":
                sys.stderr.write(
                    "keyring: lock_timeout after %ss — proceeding without HUD serialization\n"
                    % lock_timeout
                )
            else:
                sys.stderr.write(
                    "keyring: prompt lock unavailable (%s) — proceeding without HUD serialization\n"
                    % cache_dir
                )
            sys.stderr.flush()
        except Exception:
            pass
        if ctx is not None:
            try:
                ring_fn(ctx.get("agent_tty", ""))
                notify_fn(ctx)
            except Exception:
                pass
        return lookup(service, want_password=True)

    hud_proc = None
    try:
        if ctx is not None:
            try:
                ring_fn(ctx.get("agent_tty", ""))
            except Exception:
                pass
            hud_proc = _start_hud(
                ctx,
                cache_dir=cache_dir,
                source_path=hud_source,
                ready_timeout=hud_ready_timeout,
                bin_override=_hud_bin,
            )
            if hud_proc is None:
                try:
                    notify_fn(ctx)
                except Exception:
                    pass
        return lookup(service, want_password=True)
    finally:
        # Reap HUD completely BEFORE releasing the prompt lock.
        _stop_hud(hud_proc)
        _release_prompt_lock(lock_fd)


def cmd_get(service, reason=None, *, _lookup=None, _cache_dir=None,
            _lock_timeout=None, _hud_source=None, _hud_ready_timeout=None,
            _hud_bin=None, _notify_fn=None, _ring_fn=None, _log_file=None,
            _ctx_override=None):
    st, item, length, data = _serialized_lookup(
        service,
        reason,
        _lookup=_lookup,
        _cache_dir=_cache_dir,
        _lock_timeout=_lock_timeout,
        _hud_source=_hud_source,
        _hud_ready_timeout=_hud_ready_timeout,
        _hud_bin=_hud_bin,
        _notify_fn=_notify_fn,
        _ring_fn=_ring_fn,
        _log_file=_log_file,
        _ctx_override=_ctx_override,
    )
    if st == ERR_USER_CANCELED:
        sys.stderr.write("keychain: authorization DENIED for %s\n" % service)
        return 2
    if st == ERR_ITEM_NOT_FOUND:
        sys.stderr.write("keychain: no such item: %s\n" % service)
        return 1
    if st == ERR_AUTH_FAILED:
        sys.stderr.write("keychain: authorization failed for %s\n" % service)
        return 2
    if st != 0:
        sys.stderr.write("keychain: read failed for %s (OSStatus %d)\n" % (service, st))
        return 3
    if isinstance(data, (bytes, bytearray)):
        out = bytes(data)
        sys.stdout.buffer.write(out)
        sys.stdout.buffer.flush()
    else:
        out = ctypes.string_at(data, length.value)
        sys.stdout.buffer.write(out)
        sys.stdout.buffer.flush()
        sec.SecKeychainItemFreeContent(None, data)
    return 0


# The override-approval item (P1444). Generic by design: it names a purpose, never
# a credential, and its value is random bytes nobody needs to know. Defined ONCE,
# here, so the enrolment (keyring.sh) and the read (gate-override.sh) cannot drift
# apart onto two different items.
APPROVAL_SERVICE = "cp.keyring.gate-override-approval"


def cmd_approval_enroll():
    return _add_value(APPROVAL_SERVICE, os.urandom(32).hex().encode())


def cmd_approval_get(reason=None, *, _lookup=None, _cache_dir=None,
                     _lock_timeout=None, _hud_source=None, _hud_ready_timeout=None,
                     _hud_bin=None, _notify_fn=None, _ring_fn=None, _log_file=None,
                     _ctx_override=None):
    """The one-click override: the same announcement, serialized HUD, and
    per-access dialog as `get`, but the value is checked and discarded, never
    printed — approval is the successful read, not the bytes."""
    st, item, length, data = _serialized_lookup(
        APPROVAL_SERVICE,
        reason,
        _lookup=_lookup,
        _cache_dir=_cache_dir,
        _lock_timeout=_lock_timeout,
        _hud_source=_hud_source,
        _hud_ready_timeout=_hud_ready_timeout,
        _hud_bin=_hud_bin,
        _notify_fn=_notify_fn,
        _ring_fn=_ring_fn,
        _log_file=_log_file,
        _ctx_override=_ctx_override,
    )
    if st == ERR_USER_CANCELED or st == ERR_AUTH_FAILED:
        sys.stderr.write("keychain: approval DENIED\n")
        return 2
    if st == ERR_ITEM_NOT_FOUND:
        sys.stderr.write("keychain: the approval item is not enrolled\n")
        return 1
    if st != 0:
        sys.stderr.write("keychain: approval read failed (OSStatus %d)\n" % st)
        return 3
    if isinstance(data, (bytes, bytearray)):
        nbytes = len(data)
    else:
        nbytes = length.value
        sec.SecKeychainItemFreeContent(None, data)
    if nbytes <= 0:
        sys.stderr.write("keychain: the approval item decrypted to nothing — refusing\n")
        return 3
    return 0

def cmd_exists(service):
    st, _, _, _ = _find(service, want_password=False)
    return 0 if st == 0 else 1


REFERENCE_SERVICE = "cp.keyring.__shape_reference__"


def _acl_entries(service):
    """Per-ACL description of an item: which operations the ACL authorizes, and
    which applications it trusts for them.

    Two things this must get right, both of which produced wrong verdicts:

    - An **empty** application list means no application is trusted, so every
      read needs a human. A **NULL** list means *every* application is trusted —
      the gate is absent. They are opposites.
    - The authorization tags matter, not just the list sizes. Without them, an
      ACL arrangement with the same list shapes but decryption attached to a
      wide-open ACL compares equal to a properly locked item.

    Any failure to extract a trusted application is recorded as an error rather
    than skipped: dropping it would make a populated list look empty, which is
    the exact false "gate-intact" this function exists to prevent.
    """
    st, item, _, _ = _find(service, want_password=False)
    if st != 0:
        return None
    access = c_void_p()
    if _signed(sec.SecKeychainItemCopyAccess(item, byref(access))) != 0:
        return None
    acls = c_void_p()
    if _signed(sec.SecAccessCopyACLList(access, byref(acls))) != 0:
        return None
    entries = []
    for i in range(cf.CFArrayGetCount(acls)):
        acl = cf.CFArrayGetValueAtIndex(acls, i)

        count = c_uint32(64)
        buf = (c_uint32 * 64)()
        tags = None
        if _signed(sec.SecACLGetAuthorizations(
                acl, ctypes.cast(buf, POINTER(c_uint32)), byref(count))) == 0:
            tags = tuple(sorted(buf[j] for j in range(min(count.value, 64))))

        applist = c_void_p()
        desc = c_void_p()
        selector = c_uint32()
        if _signed(sec.SecACLCopyContents(acl, byref(applist), byref(desc),
                                          byref(selector))) != 0:
            entries.append({"tags": tags, "apps": None, "error": "contents"})
            continue
        if not applist:
            entries.append({"tags": tags, "apps": None, "error": None})
            continue
        names = []
        failed = False
        for j in range(cf.CFArrayGetCount(applist)):
            app = cf.CFArrayGetValueAtIndex(applist, j)
            blob = c_void_p()
            if _signed(sec.SecTrustedApplicationCopyData(app, byref(blob))) == 0 and blob:
                raw = ctypes.string_at(cf.CFDataGetBytePtr(blob),
                                       cf.CFDataGetLength(blob))
                names.append(raw.rstrip(b"\x00").decode("utf-8", "replace"))
            else:
                # Do NOT drop it. A trusted app we cannot name is still a
                # trusted app, and silently omitting it shrinks the list toward
                # the "no applications trusted" shape.
                failed = True
                names.append("<unreadable trusted application>")
        entries.append({"tags": tags, "apps": names,
                        "error": "app-extract" if failed else None})
    return entries


def _shape(entries):
    """Canonical, ORDER-INDEPENDENT fingerprint of an item's ACL list.

    SecAccessCopyACLList does not return ACLs in a stable order — measured on
    one unchanged item: (None, 0, None, None, 0) four times and
    (0, None, None, None, 0) on the fifth read. Comparing positionally
    therefore reported a perfectly locked key as DEFEATED at random, which is
    the failure that makes a security check get ignored. Compare the multiset:
    how many ACLs are wide open, plus the sorted sizes of the rest.

      locked  (-T "")  -> (3, (0, 0))
      default          -> (3, (0, 1))     one trusted application
      -A  all-apps     -> (4, (0,))       one fewer restricted ACL
    """
    if entries is None:
        return None
    parts = []
    for e in entries:
        if e["error"]:
            # An ACL we could not fully read can never be declared intact.
            parts.append(("error", e["error"], e["tags"]))
        else:
            parts.append((e["tags"],
                          "ALL-APPLICATIONS" if e["apps"] is None else len(e["apps"])))
    return tuple(sorted(parts, key=repr))


def _reference_shape():
    """The ACL shape produced by our own enrollment path, measured live.

    An item carries several ACLs and the one that gates reading is NOT at a
    fixed index (measured: a default item's trusted app lands at index 0, a
    `-T ""` item's empty list at index 1). Rather than guess which ACL governs
    decryption, create a throwaway item exactly the way enrollment does and
    compare against its shape.

    Limit of that claim, unverified: the reference reflects what macOS does
    *now*, but an already-enrolled item keeps the ACL shape it was given at ITS
    enrollment time — persisted keychain structures are not rewritten by an OS
    update. So if Apple ever changes the layout a fresh empty-list item gets,
    every key enrolled before that change would compare unequal to a
    freshly-created reference and report DEFEATED at once. That direction is a
    false positive, not a fail-open hole, and simultaneous DEFEATED across ALL
    keys right after an OS update is the signature — re-enroll one key and
    re-run verify to tell drift from compromise.
    """
    st, item, _, _ = _find(REFERENCE_SERVICE, want_password=False)
    if st == 0:
        sec.SecKeychainItemDelete(item)
    if _create_locked(REFERENCE_SERVICE, b"reference") != 0:
        return None
    shape = _shape(_acl_entries(REFERENCE_SERVICE))
    st, item, _, _ = _find(REFERENCE_SERVICE, want_password=False)
    if st == 0:
        sec.SecKeychainItemDelete(item)
    return shape


def trusted_apps(service):
    """Flat list of every application trusted to read this item without a
    prompt. Kept for diagnostics; `cmd_acl` decides pass/fail on shape."""
    entries = _acl_entries(service)
    if entries is None:
        return None
    return [n for e in entries if e["apps"] for n in e["apps"]]


def cmd_acl(services):
    reference = _reference_shape()
    if reference is None:
        sys.stderr.write("keychain: could not build a reference item — cannot "
                         "judge whether the gate is intact; refusing to guess\n")
        return 3
    worst = 0
    for service in services:
        entries = _acl_entries(service)
        shape = _shape(entries)
        if shape is None:
            print("%-44s MISSING" % service)
            worst = max(worst, 1)
        elif shape == reference:
            print("%-44s OK gate-intact" % service)
        else:
            names = [n for e in entries if e["apps"] for n in e["apps"]]
            wide = sum(1 for e in entries if e["apps"] is None and not e["error"])
            broken = [e["error"] for e in entries if e["error"]]
            if broken:
                detail = "UNREADABLE ACL (%s) — cannot certify this gate" % ",".join(broken)
            elif names:
                detail = "trusted_apps=%s" % names
            else:
                detail = ("access-control layout differs from a freshly locked item "
                          "(wide-open ACLs=%d)" % wide)
            print("%-44s DEFEATED %s" % (service, detail))
            worst = 2
    return worst


def cmd_delete(service):
    st, item, _, _ = _find(service, want_password=False)
    if st != 0:
        sys.stderr.write("keychain: no such item: %s\n" % service)
        return 1
    return 0 if _signed(sec.SecKeychainItemDelete(item)) == 0 else 3


def main(argv):
    if len(argv) < 2:
        sys.stderr.write(__doc__)
        return 1
    verb, args = argv[1], argv[2:]
    if verb == "add" and len(args) == 1:
        return cmd_add(args[0])
    if verb == "get" and len(args) in (1, 2):
        return cmd_get(args[0], args[1] if len(args) == 2 else None)
    if verb == "exists" and len(args) == 1:
        return cmd_exists(args[0])
    if verb == "acl" and args:
        return cmd_acl(args)
    if verb == "delete" and len(args) == 1:
        return cmd_delete(args[0])
    if verb == "approval-enroll" and not args:
        return cmd_approval_enroll()
    if verb == "approval-acl" and not args:
        return cmd_acl([APPROVAL_SERVICE])
    if verb == "approval-get" and len(args) in (0, 1):
        return cmd_approval_get(args[0] if args else None)
    if verb == "hud-build" and (not args or args == ["--force"]):
        return cmd_hud_build(force=("--force" in args))
    sys.stderr.write(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
