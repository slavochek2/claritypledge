#!/usr/bin/env python3
"""Built, not live: feature and fix branches whose build ran but whose work is not on main.

Reads the spec ON THE BRANCH: main's copy stays at the stage it had when the branch was cut, which is how
P1632 read "not started" for a week after the founder had tested it and asked for it to be shipped.
Read-only. One tab-separated line per piece of work, longest waiting first:
  BUILT  pn  branch  slot-or--  days-since-last-commit  open-boxes  total-boxes  title
then one indented line per open box. "BUILT none" when there is nothing. Exit 2 = it could not read the repo.
Work the founder answered "keep it open two more weeks" on the Day page is one "KEPT  pn  until-date" line instead,
for 14 days from the newest answer. Work with no worktree has no hold to carry that date (P1756 was asked three times).
"""
import argparse
import datetime
import json
import os
import re
import subprocess
import sys
import time

BRANCH = re.compile(r"^(?:feature|feat|fix)/(p\d+)(?=[-_]|$)")
KEEP_DAYS = 14
SECTION = re.compile(r"^##\s+(?:Acceptance Criteria|Done-When|Done When)\b", re.I)


def git(*args, check=True):
    r = subprocess.run(["git", *args], capture_output=True, text=True)
    if check and r.returncode:
        raise RuntimeError(f"git {' '.join(args[:3])}: {r.stderr.strip()[:200]}")
    return r.stdout


def boxes(spec):
    """(open box texts, total) inside the completion sections only."""
    inside, todo, total = False, [], 0
    for line in spec.splitlines():
        if line.startswith("## "):
            inside = bool(SECTION.match(line))
        m = re.match(r"\s*- \[([ xX])\]\s+(.*)", line) if inside else None
        if m:
            total += 1
            if m[1] == " ":
                todo.append(m[2])
    return todo, total


def settled_on_main(pn):
    """Parked on purpose (main's spec sits in the backlog), or landed with no spec to close."""
    names = [n for n in git("ls-tree", "--name-only", "main", "features/").splitlines() if re.match(rf"features/{pn}_.*\.md$", n)]
    if names:
        head = git("show", f"main:{names[0]}").split("\n---", 1)[0]
        return bool(re.search(r"^status:\s*['\"]?backlog\b", head, re.M))
    return bool(git("log", "main", "-1", "--format=%h", "-E", f"--grep=^(feat|fix)\\({pn}\\)"))


def kept(path, now):
    """{pn: unix time the founder's newest "keep" answer runs out}. No file = no answers; a bad line hides nothing."""
    newest = {}
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.readlines()
    except FileNotFoundError:
        return {}
    except OSError as e:
        raise RuntimeError(f"answers file: {e}")
    for line in lines:
        if '"cp.holds:hold:p' not in line:
            continue
        try:
            d = json.loads(line)
            m = re.fullmatch(r"cp\.holds:hold:(p\d+)", d.get("target") or "")
            if d.get("kind") != "option" or not m:
                continue
            at = datetime.datetime.fromisoformat(d["at"].replace("Z", "+00:00")).timestamp()
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
        if at <= now and at >= newest.get(m[1], (0, ""))[0]:
            newest[m[1]] = (at, "" if d.get("remove") else d.get("option_id"))
    until = {pn: at + KEEP_DAYS * 86400 for pn, (at, option) in newest.items() if option == "keep"}
    return {pn: t for pn, t in until.items() if t > now}


def rows(min_days, now):
    slots, path = {}, ""
    for line in git("worktree", "list", "--porcelain").splitlines():
        if line.startswith("worktree "):
            path = line[9:]
        elif line.startswith("branch refs/heads/"):
            m = re.search(r"/\.claude/worktrees/(w\d+)$", path)
            slots[line[18:]] = m[1] if m else "-"
    # Shipped, or closed unshipped into the archive (P1806 came back the day after the founder closed it).
    # An open spec on main wins: archived work that was taken up again is open work.
    names = git("ls-tree", "-r", "--name-only", "main", "features/").splitlines()
    closed = {m[1] for n in names if (m := re.match(r"features/(?:done|archive)/(?:.*/)?(p\d+)_[^/]*\.md$", n))}
    closed -= {m[1] for n in names if (m := re.match(r"features/(p\d+)_[^/]*\.md$", n))}
    for line in git("for-each-ref", "--format=%(refname:short)\t%(committerdate:unix)", "refs/heads").splitlines():
        branch, stamp = line.split("\t")
        m = BRANCH.match(branch)
        if not m or m[1] in closed:
            continue
        pn, days = m[1], int((now - int(stamp)) // 86400)
        if days < min_days or "+" not in {c[:1] for c in git("cherry", "main", branch).splitlines()}:
            continue
        names = [n for n in git("ls-tree", "--name-only", branch, "features/").splitlines() if re.match(rf"features/{pn}_.*\.md$", n)]
        if not names:
            continue
        spec = git("show", f"{branch}:{names[0]}")
        head = spec.split("\n---", 1)[0]
        ran = re.search(r"^pipeline_ran:\s*\[(.*?)\]", head, re.M)
        if not ran or not {"dev", "fix"} & {s.strip(" '\"") for s in ran[1].split(",")}:
            continue
        title = re.search(r"^title:\s*(.+)$", head, re.M) or re.search(r"^#\s+(.+)$", spec, re.M)
        if settled_on_main(pn):
            continue
        todo, total = boxes(spec)
        yield days, pn, branch, slots.get(branch, "-"), todo, total, (title[1].strip(" '\"") if title else names[0])


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--min-days", type=int, default=2, help="skip work touched more recently than this")
    ap.add_argument("--now", type=float, default=time.time(), help=argparse.SUPPRESS)
    ap.add_argument("--answers", default=os.path.expanduser("~/.claude-day/decisions.jsonl"),
                    help="the Day page's answers (default: %(default)s)")
    a = ap.parse_args()
    try:
        found = sorted(rows(a.min_days, a.now), key=lambda r: (-r[0], r[1]))
        keep = kept(a.answers, a.now)
    except RuntimeError as e:
        print(f"built-not-live: {e}", file=sys.stderr)
        return 2
    for pn in sorted({r[1] for r in found} & set(keep)):
        print(f"KEPT\t{pn}\t{time.strftime('%Y-%m-%d', time.gmtime(keep[pn]))}")
    found = [r for r in found if r[1] not in keep]
    for days, pn, branch, slot, todo, total, title in found:
        print("\t".join(["BUILT", pn, branch, slot, str(days), str(len(todo)), str(total), title]))
        for t in todo:
            print("    open: " + t[:220])
    if not found:
        print("BUILT none")
    return 0


if __name__ == "__main__":
    sys.exit(main())
