#!/usr/bin/env python3
"""Render the credential request log as something answerable at a glance.

The raw log carries every field needed to investigate an unexpected request.
That makes it unreadable when all you want to know is: how long ago, which
piece of work, and what was it doing. This prints those three.
"""
import datetime
import os
import re
import sys


def age(stamp):
    try:
        then = datetime.datetime.strptime(stamp, "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return "?"
    secs = (datetime.datetime.now() - then).total_seconds()
    if secs < 90:
        return "just now"
    if secs < 3600:
        return "%dm ago" % (secs // 60)
    if secs < 86400:
        return "%dh ago" % (secs // 3600)
    return "%dd ago" % (secs // 86400)


def spec_of(branch, cwd):
    """Which piece of work: the P-number if the branch names one, else the
    worktree slot, else the branch."""
    m = re.match(r"^(?:feature|fix)/(p\d+)", branch or "")
    if m:
        return m.group(1)
    m = re.search(r"worktrees/(w\d+)", cwd or "")
    if m:
        return m.group(1)
    return branch or "?"


def _parse_line(line):
    f = {}
    parts = line.strip().split(" | ")
    stamp = parts[0] if parts else ""
    for part in parts[1:]:
        if "=" in part:
            k, v = part.split("=", 1)
            f[k.strip()] = v.strip()
    return stamp, f


def _display_why(f):
    why = f.get("reason", "")
    if why in ("(no reason given)", ""):
        # Fall back to the PROGRAM, not the tail of its arguments. Taking the
        # last token printed fragments of inline scripts ("FormData()",
        # "Authorizatio") — noise where the answer should be.
        caller = f.get("caller", "").split()
        prog = os.path.basename(caller[0]) if caller else ""
        script = ""
        for tok in caller[1:4]:
            # An inline script arrives as one long argument; keep only a
            # filename-shaped fragment, never the code around it.
            m = re.search(r"([\w.-]+\.(?:mjs|js|sh|py|ts))", tok)
            if m:
                script = os.path.basename(m.group(1))
                break
        return ("(no reason) " + " ".join(x for x in (prog, script) if x)) if prog \
               else "(no reason given)"
    return why


def _display_session(f):
    """Render harness/session title cleanly across legacy and P1754 log rows."""
    title = f.get("title", "")
    harness = f.get("harness", "")
    work = spec_of(f.get("branch"), f.get("cwd"))
    if title and harness:
        return "%s: %s" % (harness, title)
    if title:
        return title
    if harness:
        return "%s · %s" % (harness, work)
    return work


def _trunc(text, width):
    if len(text) <= width:
        return text
    return text[:width - 1] + "…"


def format_requests(lines):
    """Format parsed request log lines into summary rows.

    Groups consecutive identical requests by FULL identity BEFORE truncating
    display columns, so distinct keys/sessions/reasons sharing a prefix are
    never collapsed together (P1754).
    """
    if not lines:
        return ["No credential requests recorded yet."]
    grouped = []
    for line in lines:
        stamp, f = _parse_line(line)
        full_key = f.get("key", "?")
        full_session_display = _display_session(f)
        full_why = _display_why(f)
        identity = (
            full_key,
            f.get("session", ""),
            f.get("title", ""),
            f.get("harness", ""),
            f.get("model", ""),
            f.get("branch", ""),
            f.get("cwd", ""),
            f.get("caller", ""),
            f.get("ancestry", ""),
            full_why,
        )
        when = age(stamp)
        if grouped and grouped[-1][0] == identity:
            grouped[-1][5] += 1
            grouped[-1][1] = when
        else:
            grouped.append([identity, when, full_key, full_session_display, full_why, 1])

    out_lines = ["%-10s %-26s %-28s %s" % ("WHEN", "KEY", "SESSION", "WHY")]
    for _, when, full_key, full_session_display, full_why, n in grouped:
        out_lines.append("%-10s %-26s %-28s %s%s" % (
            when,
            _trunc(full_key, 26),
            _trunc(full_session_display, 28),
            _trunc(full_why, 52),
            ("   [x%d]" % n) if n > 1 else "",
        ))
    return out_lines


def main(path, limit):
    if limit <= 0:
        print("No credential requests requested (limit=%d)." % limit)
        return 0
    import stat as _stat
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(path, flags)
    except FileNotFoundError:
        print("No credential requests recorded yet.")
        return 0
    except OSError as exc:
        sys.stderr.write("keyring-requests: cannot open %s: %s\n" % (path, exc))
        return 1
    try:
        st = os.fstat(fd)
        if not _stat.S_ISREG(st.st_mode):
            sys.stderr.write("keyring-requests: not a regular file: %s\n" % path)
            return 1
        with os.fdopen(fd, "r", encoding="utf-8", errors="replace") as fh:
            fd = None
            lines = [l for l in fh if l.strip()][-limit:]
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
    for out_line in format_requests(lines):
        print(out_line)
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.stderr.write("usage: keyring-requests.py <log-path> [limit]\n")
        sys.exit(2)
    lim = 10
    if len(sys.argv) > 2:
        try:
            lim = int(sys.argv[2])
        except ValueError:
            sys.stderr.write("usage: keyring-requests.py <log-path> [limit]\n")
            sys.exit(2)
    sys.exit(main(sys.argv[1], lim))
