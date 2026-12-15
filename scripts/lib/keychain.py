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
  repair-identity <service>...
                      re-tag items so macOS asks once per read, not twice; asks
                      for the login password in the terminal, never reads a value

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
import getpass
import hashlib
import json
import plistlib
import pwd
import signal
import re
import select
import shlex
import stat
import tempfile
import unicodedata
import time
from ctypes import POINTER, byref, c_char_p, c_long, c_uint32, c_void_p

sec = ctypes.CDLL(ctypes.util.find_library("Security"))
cf = ctypes.CDLL(ctypes.util.find_library("CoreFoundation"))

KCF_UTF8 = 0x08000100
ERR_USER_CANCELED = -128        # errSecUserCanceled — the human clicked Deny
ERR_ITEM_NOT_FOUND = -25300
ERR_INTERACTION_NOT_ALLOWED = -25308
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


def _account_home():
    """Resolve the OS account home directory without trusting caller $HOME."""
    try:
        pw = pwd.getpwuid(os.getuid())
        if pw.pw_dir:
            return pw.pw_dir
    except KeyError:
        pass
    return os.path.expanduser("~")


HUD_SOURCE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "keyring-hud.swift")
DEFAULT_CACHE_DIR = os.path.join(_account_home(), ".cache", "cp-keyring")
DEFAULT_SWIFTC = "/usr/bin/swiftc"
DEFAULT_PS = "/bin/ps"
DEFAULT_OSASCRIPT = "/usr/bin/osascript"
DEFAULT_GIT = "/usr/bin/git"
ATTRIBUTION_BUDGET_SECS = 1.5
LOCK_TIMEOUT_SECS = 120.0
HUD_READY_TIMEOUT_SECS = 1.0
HUD_BUILD_TIMEOUT_SECS = 120.0
HUD_SOURCE_MAX_BYTES = 512 * 1024
HUD_BIN_MAX_BYTES = 16 * 1024 * 1024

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
_INLINE_SHORT_CLUSTER_RE = re.compile(r"^-[A-Za-z]{1,4}$")
_DURATION_RE = re.compile(r"^\+?(?:\d+(?:\.\d*)?|\.\d+)[smhd]?$")
_ALLOWLISTED_FLAGS = frozenset({
    "--unread", "--latest", "--body", "--mark-read", "--dry-run", "--check",
    "--verify", "--status", "--list", "--all", "--force", "--verbose",
    "--quiet", "--json", "--help", "-h", "--override", "--prod", "--test",
    "--apply", "--plan", "--strict", "--watch", "--fix", "--no-verify",
    "-c", "-e",
})
_WRAPPER_EXES = frozenset({"env", "sudo", "nohup", "timeout", "time", "nice"})
_WRAPPER_VALUE_FLAGS = {
    "env": frozenset({"-u", "-C", "-S", "-P", "--unset", "--chdir", "--split-string"}),
    "sudo": frozenset({"-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-T", "-U", "--user", "--group"}),
    "nice": frozenset({"-n", "--adjustment"}),
    "timeout": frozenset({"-k", "-s", "--kill-after", "--signal"}),
}
_SAFE_CHILD_ENV_KEYS = (
    "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE",
    "DISPLAY", "__CF_USER_TEXT_ENCODING", "XPC_FLAGS", "XPC_SERVICE_NAME",
)
_HUD_PAYLOAD_FIELDS = (
    "key", "is_approval", "title", "harness", "model", "session", "reason",
    "branch", "repo", "worktree", "cwd", "caller", "ancestry", "agent_tty",
    "time", "pid", "ppid",
)


def _minimal_child_env():
    """Build a minimal non-secret environment for HUD, osascript, ps, git, and
    swiftc children. Hardcodes PATH and OS account HOME so caller-controlled
    PATH/HOME/TMPDIR and previously unlocked credentials never reach children."""
    out = {
        "PATH": "/usr/bin:/bin",
        "HOME": _account_home(),
    }
    for k in _SAFE_CHILD_ENV_KEYS:
        val = os.environ.get(k)
        if val is not None:
            out[k] = val
    return out

def _clean(text, limit=200):
    """One log line per request, always. Strip ASCII/C1 control characters,
    Unicode line/paragraph breaks, bidi/format overrides, and neutralise `|`."""
    chars = []
    for c in str(text):
        code = ord(c)
        if code < 32 or (0x7F <= code <= 0x9F) or unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp"):
            chars.append(" ")
        else:
            chars.append(c)
    return "".join(chars).replace("|", "/")[:limit].strip()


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
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=_minimal_child_env(),
            timeout=timeout,
            close_fds=True,
        )
        return out.stdout.decode("utf-8", "replace").strip()
    except Exception:
        return ""


def _safe_read_file(path, allowed_root, max_bytes, *, strict_limit=False,
                    read_tail=False, tail_bytes=0, deadline=None):
    """Read a local metadata file safely within `allowed_root`.

    Uses step-by-step openat(dir_fd) with O_DIRECTORY | O_NOFOLLOW on every
    component below `allowed_root` and O_NOFOLLOW | O_NONBLOCK on the leaf,
    eliminating intermediate-directory symlink TOCTOU and FIFO hangs while
    working cleanly when $HOME itself traverses a symlink.
    """
    if not path or not allowed_root:
        return None
    if "\x00" in path or "\x00" in allowed_root:
        return None
    if deadline is not None and time.monotonic() >= deadline:
        return None
    try:
        expanded_root = os.path.expanduser(allowed_root)
        if os.path.islink(expanded_root):
            return None
        real_root = os.path.realpath(expanded_root)
        if not os.path.isdir(real_root):
            return None
        expanded = os.path.expanduser(path)
        real_path = os.path.realpath(expanded)
        if os.path.commonpath([real_root, real_path]) != real_root or real_path == real_root:
            return None
        # Reject symlinked components explicitly by resolving relative path from
        # whichever root prefix (normpath(expanded_root) or real_root) contains
        # normpath(expanded), then walking via openat + O_NOFOLLOW.
        norm_exp = os.path.normpath(os.path.abspath(expanded))
        norm_root = os.path.normpath(os.path.abspath(expanded_root))
        rel = None
        if os.path.commonpath([norm_root, norm_exp]) == norm_root and norm_exp != norm_root:
            rel = os.path.relpath(norm_exp, norm_root)
        elif os.path.commonpath([real_root, norm_exp]) == real_root and norm_exp != real_root:
            rel = os.path.relpath(norm_exp, real_root)
        else:
            return None
        parts = [p for p in rel.split(os.sep) if p not in ("", ".")]
        if not parts or any(p == ".." for p in parts):
            return None
    except (OSError, ValueError):
        return None

    o_cloexec = getattr(os, "O_CLOEXEC", 0)
    o_dir = getattr(os, "O_DIRECTORY", 0)
    dfd = None
    fd = None
    try:
        dfd = os.open(real_root, os.O_RDONLY | o_dir | os.O_NOFOLLOW | o_cloexec)
        for part in parts[:-1]:
            if deadline is not None and time.monotonic() >= deadline:
                return None
            nxt = os.open(part, os.O_RDONLY | o_dir | os.O_NOFOLLOW | o_cloexec, dir_fd=dfd)
            os.close(dfd)
            dfd = nxt
        fd = os.open(
            parts[-1],
            os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | o_cloexec,
            dir_fd=dfd,
        )
        os.close(dfd)
        dfd = None
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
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
        for handle in (dfd, fd):
            if handle is not None:
                try:
                    os.close(handle)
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
    raw = _run_bounded([DEFAULT_PS, "-axo", "pid=,ppid=,tty=,args="], deadline, cap=0.7)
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


def _unwrap_command_tokens(tokens):
    """Skip wrapper commands (`env`, `sudo`, `timeout`, `nice`, etc.), their
    flags (including separate value arguments), and leading `KEY=VAL` pairs.
    Returns the index of the wrapped executable token, or len(tokens)."""
    idx = 0
    n = len(tokens)
    while idx < n:
        base = os.path.basename(tokens[idx]).lstrip("-")
        if base not in _WRAPPER_EXES:
            break
        val_flags = _WRAPPER_VALUE_FLAGS.get(base, frozenset())
        idx += 1
        while idx < n:
            tok = tokens[idx]
            if tok == "--":
                idx += 1
                break
            if tok.startswith("-"):
                idx += 1
                if "=" not in tok and tok in val_flags and idx < n:
                    idx += 1
                continue
            if base == "env" and "=" in tok:
                idx += 1
                continue
            break
        if base == "timeout" and idx < n and _DURATION_RE.match(tokens[idx]):
            # timeout takes a duration positional argument before CMD
            idx += 1
    return idx


_APP_BUNDLE_HEAD_RE = re.compile(r"^/(?:[^\s]| (?![/-]))+?\.app/Contents/MacOS/([^/\s]+)(?:\s|$)")


def _exe_label(args_str):
    """Extract a concise, human-readable executable/harness label from ps args.
    Never scans or emits positional arguments (P1754 Invariant #4)."""
    s = (args_str or "").strip()
    if not s:
        return ""
    if s == "Paseo Daemon" or s.startswith("Paseo Daemon "):
        return "Paseo Daemon"
    if s == "Paseo Supervisor" or s.startswith("Paseo Supervisor "):
        return "Paseo Supervisor"
    # Match macOS .app bundle ONLY at start of command (preserving spaces in
    # app bundle path while capturing only the executable basename, never args).
    m_app = _APP_BUNDLE_HEAD_RE.match(s)
    if m_app:
        base = m_app.group(1)
        if base.lower() == "ghostty":
            return "Ghostty"
        if base.lower().startswith("python"):
            return "python"
        return base
    try:
        tokens = shlex.split(s)
    except ValueError:
        tokens = s.split()
    if not tokens:
        return ""
    idx = _unwrap_command_tokens(tokens)
    if idx >= len(tokens):
        return ""
    exe_tok = tokens[idx]
    if ".app/Contents/MacOS/" in exe_tok:
        base = os.path.basename(exe_tok)
    else:
        base = os.path.basename(exe_tok).lstrip("-")
    if base in ("bun", "node") and idx + 1 < len(tokens):
        nxt = tokens[idx + 1]
        nxt_base = os.path.basename(nxt)
        if nxt_base == "omp" or "/@oh-my-pi/pi-coding-agent/" in nxt:
            return "omp"
        if nxt_base == "codex" or "/@openai/codex/" in nxt:
            return "codex"
        if nxt_base == "claude" or "/@anthropic-ai/claude-code/" in nxt:
            return "claude"
        if nxt_base == "gemini" or "/@google/gemini-cli/" in nxt:
            return "gemini"
    low = base.lower()
    if low == "ghostty":
        return "Ghostty"
    if low.startswith("python"):
        return "python"
    return base


def _is_inline_code_flag(tok):
    if tok in _INLINE_CODE_FLAGS or tok.startswith("--eval="):
        return True
    return bool(_INLINE_SHORT_CLUSTER_RE.match(tok)) and ("c" in tok or "e" in tok)

def _sanitize_caller(args_str):
    """Sanitized operation label: executable basename + script filename +
    allowlisted non-value flag names ONLY. Never emits arbitrary argv values,
    KEY=VAL assignments, URLs, or inline script bodies (P1754 Invariant #4)."""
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

    idx = _unwrap_command_tokens(tokens)
    if idx >= len(tokens):
        return "?"

    exe = os.path.basename(tokens[idx]).lstrip("-")
    if not exe:
        return "?"

    script = ""
    flags = []
    seen_unknown_flag = False
    rest = tokens[idx + 1:]
    for tok in rest:
        if _is_inline_code_flag(tok):
            if tok in _ALLOWLISTED_FLAGS:
                flags.append(tok)
            # Stop immediately so inline script bodies are never inspected or emitted.
            break
        if tok.startswith("-"):
            if "=" not in tok and tok in _ALLOWLISTED_FLAGS:
                if tok not in flags:
                    flags.append(tok)
            else:
                # An unknown flag may consume the following token as its value;
                # do not misattribute that value as the script filename.
                seen_unknown_flag = True
            continue
        if "=" in tok or "://" in tok:
            seen_unknown_flag = True
            continue
        if not script and not seen_unknown_flag:
            base = os.path.basename(tok)
            if _SCRIPT_FILE_RE.match(base):
                script = base
            else:
                # First positional arg wasn't a script file; don't capture later args.
                seen_unknown_flag = True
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
    candidates = []
    try:
        with os.scandir(agents_root) as it:
            for entry in it:
                if time.monotonic() >= deadline:
                    break
                ws = entry.name
                if not ws or ws in (".", "..") or "/" in ws:
                    continue
                if entry.is_symlink() or not entry.is_dir(follow_symlinks=False):
                    continue
                cand = os.path.join(entry.path, agent_id + ".json")
                try:
                    st = os.lstat(cand)
                    if stat.S_ISREG(st.st_mode):
                        candidates.append((st.st_mtime, cand))
                except OSError:
                    continue
    except OSError:
        return {}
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
    if not os.path.isdir(sessions_root) or os.path.islink(sessions_root):
        return {}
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
        elif rtype == "model_change":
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
    candidates = []
    try:
        with os.scandir(projects_root) as it:
            for entry in it:
                if time.monotonic() >= deadline:
                    break
                d = entry.name
                if not d or d in (".", "..") or "/" in d:
                    continue
                if entry.is_symlink() or not entry.is_dir(follow_symlinks=False):
                    continue
                cand = os.path.join(entry.path, session_id + ".jsonl")
                try:
                    st = os.lstat(cand)
                    if stat.S_ISREG(st.st_mode):
                        candidates.append((st.st_mtime, cand))
                except OSError:
                    continue
    except OSError:
        return {}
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
        [DEFAULT_GIT, "rev-parse", "--abbrev-ref", "HEAD",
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
    home = _account_home() if _home is None else _home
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
    clean_reason = _clean(reason, 200) if reason else ""
    if not clean_reason:
        clean_reason = _clean(env.get("KEYRING_REASON", ""), 200)
    claimed_reason = clean_reason or "(no reason given)"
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
            [DEFAULT_GIT, "rev-parse", "--path-format=absolute", "--git-common-dir"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=1.0,
            env=_minimal_child_env(),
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
            o_cloexec = getattr(os, "O_CLOEXEC", 0)
            lfd = os.open(
                path,
                os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW | os.O_NONBLOCK | o_cloexec,
                0o600,
            )
            try:
                if stat.S_ISREG(os.fstat(lfd).st_mode):
                    os.write(lfd, (line + "\n").encode("utf-8", "replace"))
            finally:
                os.close(lfd)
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
            [DEFAULT_OSASCRIPT, "-e", script],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=_minimal_child_env(),
            close_fds=True,
        )
    except Exception:
        pass


def _ensure_cache_dir(cache_dir):
    """Ensure ~/.cache/cp-keyring exists with 0700, owned by uid, not a symlink.
    Normalizes trailing slashes and uses open(O_DIRECTORY|O_NOFOLLOW)+fchmod
    to prevent symlink/chmod TOCTOU."""
    try:
        norm_dir = os.path.normpath(cache_dir)
        parent = os.path.dirname(norm_dir)
        if parent:
            os.makedirs(parent, exist_ok=True)
        try:
            os.mkdir(norm_dir, 0o700)
        except FileExistsError:
            pass
        o_cloexec = getattr(os, "O_CLOEXEC", 0)
        o_dir = getattr(os, "O_DIRECTORY", 0)
        dfd = os.open(norm_dir, os.O_RDONLY | o_dir | os.O_NOFOLLOW | o_cloexec)
        try:
            st = os.fstat(dfd)
            if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid():
                return None
            if (st.st_mode & 0o077) != 0:
                os.fchmod(dfd, 0o700)
                st = os.fstat(dfd)
                if not stat.S_ISDIR(st.st_mode) or (st.st_mode & 0o077) != 0:
                    return None
            return norm_dir
        finally:
            os.close(dfd)
    except OSError:
        return None


def _wait_for_previous_hud(lock_fd, wait_secs=0.5):
    """If a previous lock holder died (e.g. SIGKILL) while its HUD was still
    exiting on pipe EOF, wait briefly for that PID so two HUD cards never overlap."""
    try:
        os.lseek(lock_fd, 0, os.SEEK_SET)
        raw = os.read(lock_fd, 64).decode("ascii", "replace").strip()
    except OSError:
        return
    if raw.startswith("hud_pid="):
        try:
            prev_pid = int(raw.split("=", 1)[1].strip())
        except ValueError:
            prev_pid = 0
        if prev_pid > 1 and prev_pid != os.getpid():
            end = time.monotonic() + wait_secs
            while time.monotonic() < end:
                try:
                    os.kill(prev_pid, 0)
                    time.sleep(0.025)
                except ProcessLookupError:
                    break
                except PermissionError:
                    break
    _clear_lock_hud_pid(lock_fd)


def _write_lock_hud_pid(lock_fd, hud_pid):
    if lock_fd is None or not hud_pid:
        return
    try:
        os.lseek(lock_fd, 0, os.SEEK_SET)
        os.ftruncate(lock_fd, 0)
        os.write(lock_fd, ("hud_pid=%d\n" % int(hud_pid)).encode("ascii"))
    except OSError:
        pass


def _clear_lock_hud_pid(lock_fd):
    if lock_fd is None:
        return
    try:
        os.lseek(lock_fd, 0, os.SEEK_SET)
        os.ftruncate(lock_fd, 0)
    except OSError:
        pass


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
    flags = os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(lock_path, flags, 0o600)
    except OSError:
        return None, "unavailable"
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            os.close(fd)
            return None, "unavailable"
        if (st.st_mode & 0o077) != 0:
            os.fchmod(fd, 0o600)
        deadline = time.monotonic() + max(0.0, float(timeout_secs))
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                _wait_for_previous_hud(fd)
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
    _clear_lock_hud_pid(fd)
    try:
        fcntl.flock(fd, fcntl.LOCK_UN)
    except OSError:
        pass
    try:
        os.close(fd)
    except OSError:
        pass


def _read_regular_bounded(path, max_bytes, *, nofollow=False):
    """Read a regular file non-blockingly up to `max_bytes`; returns None on
    FIFO/non-regular/error/oversize."""
    flags = os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0)
    if nofollow:
        flags |= os.O_NOFOLLOW
    try:
        fd = os.open(path, flags)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_size > max_bytes:
            return None
        data = _read_fd_exact(fd, max_bytes + 1)
        if len(data) > max_bytes:
            return None
        return data
    except OSError:
        return None
    finally:
        try:
            os.close(fd)
        except OSError:
            pass


def _hud_source_bytes_and_sha256(source_path=HUD_SOURCE_PATH):
    raw = _read_regular_bounded(source_path, HUD_SOURCE_MAX_BYTES, nofollow=False)
    if raw is None:
        return None, None
    return raw, hashlib.sha256(raw).hexdigest()


def _hud_source_sha256(source_path=HUD_SOURCE_PATH):
    _, digest = _hud_source_bytes_and_sha256(source_path)
    return digest


def _hud_binary_ready(cache_dir, source_path=HUD_SOURCE_PATH, bin_override=None):
    """Check whether the cached HUD binary exists, has safe ownership/mode,
    is a regular file (non-blocking), and matches both the Swift source SHA-256
    and the binary SHA-256 recorded at build time. Never invokes swiftc."""
    expected_src_hash = _hud_source_sha256(source_path)
    if not expected_src_hash:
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
    o_cloexec = getattr(os, "O_CLOEXEC", 0)
    # Open binary non-blockingly to verify type, owner, mode, and compute digest
    try:
        bfd = os.open(bin_path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | o_cloexec)
    except OSError:
        return None, "missing_binary"
    try:
        st = os.fstat(bfd)
        if not stat.S_ISREG(st.st_mode):
            return None, "not_regular"
        if st.st_uid != os.getuid():
            return None, "wrong_owner"
        if (st.st_mode & 0o022) != 0 or (st.st_mode & 0o100) == 0:
            return None, "bad_mode"
        if st.st_size > HUD_BIN_MAX_BYTES:
            return None, "bad_binary_size"
        h = hashlib.sha256()
        remaining = HUD_BIN_MAX_BYTES + 1
        while remaining > 0:
            chunk = os.read(bfd, min(65536, remaining))
            if not chunk:
                break
            h.update(chunk)
            remaining -= len(chunk)
        if remaining <= 0:
            return None, "bad_binary_size"
        actual_bin_hash = h.hexdigest()
    except OSError:
        return None, "unreadable_binary"
    finally:
        os.close(bfd)

    try:
        hfd = os.open(hash_path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | o_cloexec)
    except OSError:
        return None, "missing_hash"
    try:
        hst = os.fstat(hfd)
        if not stat.S_ISREG(hst.st_mode) or hst.st_uid != os.getuid() or (hst.st_mode & 0o022) != 0:
            return None, "bad_hash_file"
        stored = _read_fd_exact(hfd, 256).decode("ascii", "replace").strip()
    except OSError:
        return None, "bad_hash_file"
    finally:
        os.close(hfd)

    if ":" not in stored:
        return None, "stale_hash"
    stored_src, stored_bin = stored.split(":", 1)
    if stored_src != expected_src_hash or stored_bin != actual_bin_hash:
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


def _acquire_build_lock_shared(cache_dir):
    """Try a non-blocking shared flock on hud.build.lock so _start_hud never
    races a concurrent hud-build swap. Fails closed to notification fallback on
    symlink/unsafe lock files or active build contention."""
    verified_dir = _ensure_cache_dir(cache_dir)
    if not verified_dir:
        return None, "unsafe_cache_dir"
    build_lock_path = os.path.join(verified_dir, "hud.build.lock")
    o_cloexec = getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(
            build_lock_path,
            os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK | o_cloexec,
            0o600,
        )
    except OSError:
        return None, "unsafe_build_lock"
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            os.close(fd)
            return None, "unsafe_build_lock"
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        return fd, "ok"
    except BlockingIOError:
        os.close(fd)
        return None, "build_in_progress"
    except OSError:
        try:
            os.close(fd)
        except OSError:
            pass
        return None, "unsafe_build_lock"

def _start_hud(ctx, *, cache_dir=DEFAULT_CACHE_DIR, source_path=HUD_SOURCE_PATH,
               ready_timeout=HUD_READY_TIMEOUT_SECS, bin_override=None, lock_fd=None):
    """Spawn pre-built HUD with close_fds=True and wait ≤1s for READY\\n.
    Records HUD PID into `lock_fd` immediately after Popen so a SIGKILL during
    startup still lets a queued successor wait for the dying HUD."""
    shared_fd = None
    if bin_override is None:
        shared_fd, lock_st = _acquire_build_lock_shared(cache_dir)
        if lock_st != "ok":
            try:
                sys.stderr.write(
                    "keyring: context HUD unavailable (%s) — run ./scripts/keyring.sh hud-build\n"
                    % lock_st
                )
                sys.stderr.flush()
            except Exception:
                pass
            return None
    proc = None
    try:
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
                env=_minimal_child_env(),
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
        # Record HUD PID immediately so even a SIGKILL before READY leaves a
        # handoff PID for any queued successor.
        _write_lock_hud_pid(lock_fd, proc.pid)
    finally:
        if shared_fd is not None:
            try:
                fcntl.flock(shared_fd, fcntl.LOCK_UN)
            except OSError:
                pass
            try:
                os.close(shared_fd)
            except OSError:
                pass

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
    _clear_lock_hud_pid(lock_fd)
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
    """Idempotently compile keyring-hud.swift into ~/.cache/cp-keyring/hud.

    Acquires `hud.build.lock` BEFORE reading the Swift source so concurrent
    builds never overwrite a newer build with an older snapshot, compiles the
    exact hashed snapshot, and records `source_sha256:binary_sha256`.
    """
    cache_dir = DEFAULT_CACHE_DIR if _cache_dir is None else _cache_dir
    source_path = HUD_SOURCE_PATH if _source_path is None else _source_path
    compiler = DEFAULT_SWIFTC if _compiler is None else _compiler

    verified_dir = _ensure_cache_dir(cache_dir)
    if not verified_dir:
        sys.stderr.write("keyring: cannot prepare safe cache dir: %s\n" % cache_dir)
        return 1

    build_lock_path = os.path.join(verified_dir, "hud.build.lock")
    o_cloexec = getattr(os, "O_CLOEXEC", 0)
    blfd = None
    try:
        blfd = os.open(
            build_lock_path,
            os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK | o_cloexec,
            0o600,
        )
        st = os.fstat(blfd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            sys.stderr.write("keyring: unsafe build lock: %s\n" % build_lock_path)
            os.close(blfd)
            return 1
        lock_deadline = time.monotonic() + 60.0
        while True:
            try:
                fcntl.flock(blfd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= lock_deadline:
                    sys.stderr.write("keyring: timed out waiting for HUD build lock\n")
                    os.close(blfd)
                    return 1
                time.sleep(0.05)
        st = os.fstat(blfd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid():
            sys.stderr.write("keyring: unsafe build lock: %s\n" % build_lock_path)
            os.close(blfd)
            return 1
        if (st.st_mode & 0o077) != 0:
            os.fchmod(blfd, 0o600)
    except OSError as exc:
        if blfd is not None:
            try:
                os.close(blfd)
            except OSError:
                pass
        sys.stderr.write("keyring: cannot acquire HUD build lock: %s\n" % exc)
        return 1

    bin_path = os.path.join(verified_dir, "hud")
    hash_path = os.path.join(verified_dir, "hud.sha256")
    tmp_src = None
    tmp_bin = None
    tmp_hash = None
    try:
        source_bytes, source_hash = _hud_source_bytes_and_sha256(source_path)
        if source_bytes is None or not source_hash:
            sys.stderr.write("keyring: HUD source missing or unreadable: %s\n" % source_path)
            return 1

        if not force:
            existing, status = _hud_binary_ready(verified_dir, source_path=source_path)
            if status == "ok" and existing:
                sys.stdout.write("keyring: HUD is up to date (%s)\n" % bin_path)
                return 0

        fd_src, tmp_src = tempfile.mkstemp(prefix=".hud.src.", suffix=".swift", dir=verified_dir)
        with os.fdopen(fd_src, "wb") as sfh:
            sfh.write(source_bytes)
        os.chmod(tmp_src, 0o600)

        fd_bin, tmp_bin = tempfile.mkstemp(prefix=".hud.tmp.", dir=verified_dir)
        os.close(fd_bin)
        res = subprocess.run(
            [compiler, "-O", "-framework", "AppKit", "-o", tmp_bin, tmp_src],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=_minimal_child_env(),
            timeout=HUD_BUILD_TIMEOUT_SECS,
            close_fds=True,
        )
        if res.returncode != 0:
            err = res.stderr.decode("utf-8", "replace").strip()
            sys.stderr.write("keyring: HUD compile failed (exit %d)%s\n" % (
                res.returncode, (":\n" + err) if err else ""
            ))
            return 1
        os.chmod(tmp_bin, 0o700)
        bin_bytes = _read_regular_bounded(tmp_bin, HUD_BIN_MAX_BYTES, nofollow=True)
        if bin_bytes is None:
            sys.stderr.write("keyring: compiled HUD binary unreadable or oversized\n")
            return 1
        bin_hash = hashlib.sha256(bin_bytes).hexdigest()

        fd_hash, tmp_hash = tempfile.mkstemp(prefix=".hud.sha256.tmp.", dir=verified_dir)
        with os.fdopen(fd_hash, "w", encoding="ascii") as hfh:
            hfh.write("%s:%s\n" % (source_hash, bin_hash))
        os.chmod(tmp_hash, 0o600)
        os.replace(tmp_bin, bin_path)
        tmp_bin = None
        os.replace(tmp_hash, hash_path)
        tmp_hash = None
        sys.stdout.write("keyring: built HUD (%s)\n" % bin_path)
        return 0
    except (OSError, subprocess.TimeoutExpired) as exc:
        sys.stderr.write("keyring: HUD compile failed: %s\n" % exc)
        return 1
    finally:
        for leftover in (tmp_src, tmp_bin, tmp_hash):
            if leftover and os.path.exists(leftover):
                try:
                    os.unlink(leftover)
                except OSError:
                    pass
        try:
            fcntl.flock(blfd, fcntl.LOCK_UN)
        except OSError:
            pass
        try:
            os.close(blfd)
        except OSError:
            pass

def _fallback_ctx(service, reason, log_file=None):
    """Minimal attribution record used if `_request_context` raises unexpectedly,
    ensuring stderr and the audit log still record the request."""
    key_name = service[len("cp.keyring."):] if service.startswith("cp.keyring.") else service
    clean_reason = _clean(reason, 200) if reason else _clean(os.environ.get("KEYRING_REASON", ""), 200)
    return {
        "title": "",
        "harness": "shell",
        "model": "",
        "agent_tty": "",
        "time": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "key": _clean(key_name, 80),
        "is_approval": service == APPROVAL_SERVICE,
        "reason": clean_reason or "(no reason given)",
        "session": "shell · %d" % os.getppid(),
        "branch": "?",
        "repo": "",
        "worktree": "",
        "cwd": "?",
        "caller": "?",
        "ancestry": "?",
        "pid": os.getpid(),
        "ppid": os.getppid(),
        "tty": "?",
        "_log_path": log_file,
    }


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

    try:
        ctx = _ctx_override if _ctx_override is not None else _request_context(
            service, reason, _log_file=_log_file
        )
    except Exception:
        ctx = _fallback_ctx(service, reason, log_file=_log_file)
    try:
        _announce_stderr_and_log(ctx, log_path=_log_file)
    except Exception:
        # Never let attribution block the read it is describing.
        pass

    # Pre-flight existence check (never decrypts, never prompts): avoid
    # acquiring the lock or flashing the HUD for unenrolled keys or
    # non-interactive keychain errors.
    pre_st, _, _, _ = lookup(service, want_password=False)
    if pre_st in (ERR_ITEM_NOT_FOUND, ERR_INTERACTION_NOT_ALLOWED):
        return pre_st, None, None, None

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
        try:
            ring_fn(ctx.get("agent_tty", ""))
            notify_fn(ctx)
        except Exception:
            pass
        return lookup(service, want_password=True)

    hud_proc = None
    prev_sigterm = None
    try:
        def _on_sigterm(_signum, _frame):
            raise SystemExit(143)
        try:
            prev_sigterm = signal.signal(signal.SIGTERM, _on_sigterm)
        except (ValueError, OSError):
            prev_sigterm = None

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
            lock_fd=lock_fd,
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
        if prev_sigterm is not None:
            try:
                signal.signal(signal.SIGTERM, prev_sigterm)
            except (ValueError, OSError):
                pass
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
    asks_twice = 0
    for service in services:
        entries = _acl_entries(service)
        shape = _shape(entries)
        if shape is None:
            print("%-44s MISSING" % service)
            worst = max(worst, 1)
        elif shape == reference:
            print("%-44s OK gate-intact" % service)
            if _partitions(_find(service, want_password=False)[1]) != APPLE_PARTITION:
                asks_twice += 1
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
    if asks_twice:
        print("NOTE: %d item(s) will raise TWO dialogs per read (made by another "
              "Python build).\n      Still locked. Fix once, in a terminal: "
              "./scripts/keyring.sh repair-identity" % asks_twice)
    return worst


# --- One dialog per read: the item's partition list -------------------------
#
# Besides its ACL, every item records which code identity created it (its
# "partition list"). A reader with another identity gets a SECOND password dialog
# after the first is approved. Homebrew's Python is ad-hoc signed, so its identity
# is a hash of that exact build: the 3.14 -> 3.15 upgrade on 2026-12-12 made every
# read ask twice. Apple's /usr/bin/python3 is always "apple:", so this file runs
# under it. The partition list never replaces the ACL dialog: the empty ACL still
# demands a human on every read.
APPLE_PYTHON = "/usr/bin/python3"
APPLE_PARTITION = ["apple:"]

sec.SecKeychainItemSetAccessWithPassword.restype = c_uint32
sec.SecKeychainItemSetAccessWithPassword.argtypes = [c_void_p, c_void_p, c_uint32, c_char_p]
sec.SecACLSetContents.restype = c_uint32
sec.SecACLSetContents.argtypes = [c_void_p, c_void_p, c_void_p, c_uint32]
cf.CFStringGetCString.restype = ctypes.c_ubyte
cf.CFStringGetCString.argtypes = [c_void_p, c_char_p, c_long, c_uint32]


def _partition_acl(item):
    """(access, acl, applist, selector, partitions) of an item, or None. Never prompts."""
    access, acls = c_void_p(), c_void_p()
    if _signed(sec.SecKeychainItemCopyAccess(item, byref(access))) != 0:
        return None
    if _signed(sec.SecAccessCopyACLList(access, byref(acls))) != 0:
        return None
    for i in range(cf.CFArrayGetCount(acls)):
        acl = cf.CFArrayGetValueAtIndex(acls, i)
        applist, desc, selector = c_void_p(), c_void_p(), c_uint32()
        if _signed(sec.SecACLCopyContents(acl, byref(applist), byref(desc),
                                          byref(selector))) != 0 or not desc:
            continue
        buf = ctypes.create_string_buffer(65536)
        if not cf.CFStringGetCString(desc, buf, len(buf), KCF_UTF8):
            continue
        try:
            parts = plistlib.loads(bytes.fromhex(buf.value.decode()))["Partitions"]
        except Exception:
            continue   # an ordinary ACL: its description is a label, not a hex plist
        return access, acl, applist, selector.value, list(parts)
    return None


def _partitions(item):
    found = _partition_acl(item)
    return found[4] if found else None


def _set_apple_partition(item, password):
    """Replace only the partition list. The value is never decrypted."""
    found = _partition_acl(item)
    if found is None:
        return -1
    access, acl, applist, selector, _ = found
    text = plistlib.dumps({"Partitions": APPLE_PARTITION}).hex().encode()
    desc = cf.CFStringCreateWithCString(None, text, KCF_UTF8)
    st = _signed(sec.SecACLSetContents(acl, applist, desc, selector))
    if st != 0:
        return st
    return _signed(sec.SecKeychainItemSetAccessWithPassword(
        item, access, len(password), password))


def cmd_repair_identity(services):
    if not sys.stdin.isatty():
        sys.stderr.write("keychain: repair-identity asks for your login password, so run "
                         "it yourself in a terminal\n")
        return 1
    todo = []
    for service in services:
        st, item, _, _ = _find(service, want_password=False)
        if st == 0 and _partitions(item) != APPLE_PARTITION:
            todo.append((service, item))
    if not todo:
        print("Nothing to repair: every enrolled item already asks once.")
        return 0
    print("%d item(s) ask twice per read. Your login password re-tags them; no key "
          "is read." % len(todo))
    password = getpass.getpass("Mac login password: ").encode()
    # A failure must come back as a status, not as one more dialog.
    sec.SecKeychainSetUserInteractionAllowed(ctypes.c_ubyte(0))
    for n, (service, item) in enumerate(todo):
        before = _shape(_acl_entries(service))
        st = _set_apple_partition(item, password)
        if st != 0:
            # Stop at the first: a wrong password would otherwise be tried on each.
            sys.stderr.write("keychain: stopped at %s (OSStatus %d%s); %d of %d repaired\n" % (
                service, st, ", wrong password" if st == ERR_AUTH_FAILED else "", n, len(todo)))
            return 3
        after = _find(service, want_password=False)[1]
        if _partitions(after) != APPLE_PARTITION or _shape(_acl_entries(service)) != before:
            sys.stderr.write("keychain: %s did not verify after the change; run "
                             "keyring.sh verify\n" % service)
            return 3
        print("%-44s repaired" % service)
    return 0


def _use_apple_python():
    """Re-run this file under Apple's Python (see above). Same pid, same stdio."""
    if "cp_apple" in sys._xoptions or sys.platform != "darwin":
        return
    if not os.access(APPLE_PYTHON, os.X_OK):
        sys.stderr.write("keychain: %s is missing, so macOS may ask twice\n" % APPLE_PYTHON)
        return
    # Homebrew's launcher leaves this set, and it misdirects another Python.
    os.environ.pop("__PYVENV_LAUNCHER__", None)
    sys.stderr.flush()
    os.execv(APPLE_PYTHON, [APPLE_PYTHON, "-X", "cp_apple", os.path.abspath(__file__)]
             + sys.argv[1:])


def cmd_delete(service):
    st, item, _, _ = _find(service, want_password=False)
    if st != 0:
        sys.stderr.write("keychain: no such item: %s\n" % service)
        return 1
    return 0 if _signed(sec.SecKeychainItemDelete(item)) == 0 else 3


AGENT_ENV_MARKERS = ("CLAUDE_CODE_SESSION_ID", "PASEO_AGENT_ID", "PI_SESSION_FILE",
                     "CODEX_THREAD_ID", "GEMINI_CLI")


def _agent_without_reason(service, reason, env=None):
    """An AI agent asking for a key must say why: the founder approves the dialog
    on that reason. Refused before any dialog, with the exact retry, so the agent
    is never stuck and the founder never approves blind (decisions.md 2026-12-11)."""
    env = os.environ if env is None else env
    if (reason or "").strip() or env.get("KEYRING_REASON", "").strip():
        return False
    if not any(env.get(k) for k in AGENT_ENV_MARKERS):
        return False
    # A missing item keeps its own answer ("no such item"), so callers that
    # probe for absence behave as before.
    return cmd_exists(service) == 0


def _refuse_no_reason(key):
    sys.stderr.write(
        "keychain: REFUSED %s, no reason given. The founder approves this request\n"
        "  on its reason, so an agent must state one. Retry the same command with:\n"
        "    KEYRING_REASON=\"what this key is for, in one line\" followed by the same command\n"
        "  No dialog was shown; nothing was read.\n" % key
    )
    return 4


def main(argv):
    if len(argv) < 2:
        sys.stderr.write(__doc__)
        return 1
    verb, args = argv[1], argv[2:]
    if verb == "add" and len(args) == 1:
        return cmd_add(args[0])
    if verb == "get" and len(args) in (1, 2):
        reason = args[1] if len(args) == 2 else None
        if _agent_without_reason(args[0], reason):
            return _refuse_no_reason(args[0])
        return cmd_get(args[0], reason)
    if verb == "exists" and len(args) == 1:
        return cmd_exists(args[0])
    if verb == "acl" and args:
        return cmd_acl(args)
    if verb == "delete" and len(args) == 1:
        return cmd_delete(args[0])
    if verb == "repair-identity" and args:
        return cmd_repair_identity(args + [APPROVAL_SERVICE])
    if verb == "approval-enroll" and not args:
        return cmd_approval_enroll()
    if verb == "approval-acl" and not args:
        return cmd_acl([APPROVAL_SERVICE])
    if verb == "approval-get" and len(args) in (0, 1):
        reason = args[0] if args else None
        if _agent_without_reason(APPROVAL_SERVICE, reason):
            return _refuse_no_reason("the override approval")
        return cmd_approval_get(reason)
    if verb == "hud-build" and (not args or args == ["--force"]):
        return cmd_hud_build(force=("--force" in args))
    sys.stderr.write(__doc__)
    return 1


if __name__ == "__main__":
    _use_apple_python()
    sys.exit(main(sys.argv))
