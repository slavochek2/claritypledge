#!/usr/bin/env python3
"""Resolve the one safe cherry-pick clash shape in supabase/deploy-manifest.json (P1769).

The manifest lists the migrations applied to each database, newest last. When main and a
branch both added versions, git sees two edits to the same lines and stops. If the clash
holds nothing but 14-digit version lines of a "migrations" list, the answer is mechanical:
keep every version from both sides, sorted. Every other shape is left exactly as it is.

Never takes one side (docs/decisions.md 2026-08-10 [process]), and never vouches that a
version is really applied: it keeps what both sides already claimed.

The clash text decides WHETHER to resolve. A second, independent reading of all three
versions as JSON decides whether the RESULT may be written: each list must be the union of
both full lists, prod must be main's byte for byte, and nothing else may differ from a
plain three-way merge.

Usage (from the repo root, during a conflicted cherry-pick):
    python3 scripts/lib/manifest-merge.py supabase/deploy-manifest.json

Exit 0: resolved and staged. Line 1 is "blob " and the id of the staged content (the caller
        compares it with what lands), line 2 a summary.
Exit 1: not the safe shape; nothing written, the clash is untouched. Reason on stdout.
Exit 2: could not run; nothing staged. Reason on stdout.

Output never contains shell redirect characters (.claude/rules/shell-safety.md).

Test-only knobs, unset in real use: MANIFEST_MERGE_TEST_CRASH=1 dies after the file is
replaced and before it is staged; MANIFEST_MERGE_TEST_CORRUPT=1 drops one version from the
computed result, so the canary can prove the result check refuses it.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from datetime import datetime

VERSION_LINE = re.compile(r'^([ \t]*)"([0-9]{14})"(,?)\n$')
LIST_OPEN = re.compile(r'^[ \t]*"migrations"[ \t]*:[ \t]*\[[ \t]*\n$')
ANY_VERSION_LINE = re.compile(r'^[ \t]*"[0-9]+",?\n$')
MARK = 31  # longer than git's default, so no default-size marker can be confused with it
ABSENT = object()


class Refuse(Exception):
    """Not the safe shape: leave the clash for a person."""


class CannotRun(Exception):
    """Nothing could be decided."""


def git(*args, data=None):
    return subprocess.run(["git", *args], input=data, capture_output=True)


def stages(path):
    """{stage: (mode, bytes, object id)} for the unmerged index entries of path."""
    r = git("ls-files", "-u", "-z", "--", path)
    if r.returncode != 0:
        raise CannotRun("git could not list the clash")
    out = {}
    for entry in r.stdout.split(b"\0"):
        if not entry:
            continue
        meta, _, name = entry.partition(b"\t")
        if name.decode("utf-8", "replace") != path:
            continue
        mode, oid, n = meta.decode().split()
        blob = git("cat-file", "blob", oid)
        if blob.returncode != 0:
            raise CannotRun("git could not read one side of the clash")
        out[int(n)] = (mode, blob.stdout, oid)
    return out


def no_duplicates(pairs):
    seen = {}
    for k, v in pairs:
        if k in seen:
            raise Refuse("a key appears twice")
        seen[k] = v
    return seen


def not_json(name):
    # Python reads NaN and Infinity; JSON has neither.
    raise ValueError(name)


def parse(text, who):
    try:
        doc = json.loads(text, object_pairs_hook=no_duplicates, parse_constant=not_json)
    except Refuse as e:
        raise Refuse(f"{who}: {e}")
    except ValueError:
        raise Refuse(f"{who} is not valid JSON")
    if not isinstance(doc, dict) or any(not isinstance(v, dict) for v in doc.values()):
        raise Refuse(f"{who} does not have the expected sections")
    for sec in doc.values():
        ms = sec.get("migrations", [])
        if not isinstance(ms, list) or any(not isinstance(m, str) for m in ms):
            raise Refuse(f"{who} has a migrations list that is not a list of versions")
    return doc


def raw_section(text, name):
    """The exact text of one top-level key and value with the blanks around it, or None when the key is absent.

    parse() has already accepted the text, so the walk cannot fail on malformed input.
    """
    dec, ws = json.JSONDecoder(), re.compile(r"[ \t\r\n]*")
    start = text.index("{") + 1
    i = ws.match(text, start).end()
    while text[i] != "}":
        key, i = dec.raw_decode(text, i)
        i = ws.match(text, ws.match(text, i).end() + 1).end()  # past the colon
        _, end = dec.raw_decode(text, i)
        if key == name:
            return text[start:ws.match(text, end).end()]
        i = ws.match(text, end).end()
        if text[i] == ",":
            start = i + 1
            i = ws.match(text, start).end()
    return None


def merge_text(base, ours, theirs):
    """git's own three-way merge as text, with every clash marked. Returns (text, clashes)."""
    with tempfile.TemporaryDirectory() as d:
        names = []
        for n, blob in (("ours", ours), ("base", base), ("theirs", theirs)):
            p = os.path.join(d, n)
            with open(p, "wb") as f:
                f.write(blob)
            names.append(p)
        r = git("-c", "merge.conflictStyle=merge", "merge-file", "-p", "-q",
                f"--marker-size={MARK}", "-L", "ours", "-L", "base", "-L", "theirs", *names)
    # The exit code is the number of clashes, capped at 127; above that is an error.
    if r.returncode < 0 or r.returncode > 127:
        raise CannotRun("git merge-file failed")
    return r.stdout.decode("utf-8"), r.returncode


def in_migrations_list(out):
    """True when the lines written so far end inside an open "migrations" list."""
    for line in reversed(out):
        if LIST_OPEN.match(line):
            return True
        if not ANY_VERSION_LINE.match(line):
            return False
    return False


def resolve_clashes(text):
    """Replace each marked clash with the sorted union of its two sides."""
    lines = text.splitlines(keepends=True)
    out, i, n = [], 0, 0
    while i < len(lines):
        if not lines[i].startswith("<" * MARK):
            out.append(lines[i])
            i += 1
            continue
        mid = next((j for j in range(i, len(lines)) if lines[j] == "=" * MARK + "\n"), None)
        end = next((j for j in range(i, len(lines)) if lines[j].startswith(">" * MARK)), None)
        if mid is None or end is None or end < mid:
            raise Refuse("the clash markers could not be read")
        sides = [lines[i + 1:mid], lines[mid + 1:end]]
        parsed = [[VERSION_LINE.match(x) for x in side] for side in sides]
        if any(m is None for side in parsed for m in side):
            raise Refuse("a clash holds something other than 14-digit version lines")
        if not in_migrations_list(out):
            raise Refuse("a clash is outside a migrations list")
        indents = {m.group(1) for side in parsed for m in side}
        if len(indents) != 1:
            raise Refuse("the clashing lines are indented differently")
        indent = indents.pop()
        counts = [Counter(m.group(2) for m in side) for side in parsed]
        union = sorted((counts[0] | counts[1]).elements())
        after = next((x for x in lines[end + 1:] if x.strip()), "")
        last_in_list = after.lstrip().startswith("]")
        for k, v in enumerate(union):
            comma = "" if last_in_list and k == len(union) - 1 else ","
            out.append(f'{indent}"{v}"{comma}\n')
        n += 1
        i = end + 1
    if n == 0:
        raise Refuse("no version clash was found")
    return "".join(out), n


def when(value, name):
    try:
        if re.search(r"\.\d{7}", value):
            raise ValueError  # finer than can be compared
        t = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (AttributeError, TypeError, ValueError):
        raise Refuse(f"{name} is not a date")
    if t.tzinfo is None:
        raise Refuse(f"{name} has no time zone")
    return t


def three_way(b, o, t, where):
    """The plain three-way merge of one value, or a refusal when both sides changed it."""
    if o == t or t == b:
        return o
    if o == b:
        return t
    if all(isinstance(x, dict) for x in (b, o, t)):
        merged = {}
        for k in list(o) + [k for k in t if k not in o]:
            v = three_way(b.get(k, ABSENT), o.get(k, ABSENT), t.get(k, ABSENT), f"{where}.{k}")
            if v is not ABSENT:
                merged[k] = v
        return merged
    raise Refuse(f"{where} was changed on both sides")


def check_result(docs, texts):
    """Refuse unless the merged document is exactly what the invariants allow."""
    base, ours, theirs, got = docs["base"], docs["main"], docs["the branch"], docs["the result"]

    if raw_section(texts["the branch"], "prod") != raw_section(texts["base"], "prod"):
        raise Refuse("the branch changed the prod section")
    if raw_section(texts["the result"], "prod") != raw_section(texts["main"], "prod"):
        raise Refuse("the result would change main's prod section")

    stripped = {}
    for name, doc in docs.items():
        stripped[name] = {s: {k: v for k, v in sec.items() if k != "migrations"}
                          for s, sec in doc.items()}
    # Everything that is not a migrations list must be a plain three-way merge.
    want = three_way(stripped["base"], stripped["main"], stripped["the branch"], "manifest")
    if stripped["the result"] != want:
        raise Refuse("the result differs from a plain merge outside the migrations lists")

    for s in sorted(set(base) | set(ours) | set(theirs)):
        b, o, t = (Counter(d.get(s, {}).get("migrations", [])) for d in (base, ours, theirs))
        for v in b:
            if o[v] < b[v] or t[v] < b[v]:
                raise Refuse(f"a version was removed from {s}")
        if s == "prod":
            continue  # main's, byte for byte (checked above)
        merged = got.get(s, {}).get("migrations", [])
        if merged != sorted((o | t).elements()):
            raise Refuse(f"the {s} list would not be the sorted union of both sides")
        for k, v in ours.get(s, {}).items():
            new = got.get(s, {}).get(k)
            if k.endswith("_deployed_at") and new != v and when(new, k) < when(v, k):
                raise Refuse(f"{s}.{k} would move backwards")


def reopen_clash(path, st, before):
    """Put the file and the three sides of the clash back as they were."""
    entries = f"0 {'0' * len(st[2][2])}\t{path}\n" + "".join(
        f"{st[n][0]} {st[n][2]} {n}\t{path}\n" for n in sorted(st))
    done = git("update-index", "--index-info", data=entries.encode())
    with open(path, "wb") as f:
        f.write(before)
    if done.returncode != 0:
        raise CannotRun("the clash could not be put back; what is staged was not checked")


def replace_and_stage(path, data, mode, st):
    with open(path, "rb") as f:
        before = f.read()
    fd, tmp = tempfile.mkstemp(prefix=".manifest-merge.", dir=os.path.dirname(path) or ".")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        if stages(path) != st:
            raise CannotRun("the clash changed meanwhile")
        os.chmod(tmp, 0o755 if mode == "100755" else 0o644)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    if os.environ.get("MANIFEST_MERGE_TEST_CRASH") == "1":
        os._exit(137)
    blob = git("hash-object", "--stdin", data=data).stdout.decode().strip()
    added = git("add", "--", path)
    staged = git("rev-parse", "-q", "--verify", f":0:{path}").stdout.decode().strip()
    if added.returncode != 0 or not blob or staged != blob:
        # Nothing but the checked content may stay staged: the next --resume would take it
        # for a person's own resolution. But a file that is no longer what was written here is
        # another session's work (a deploy stamp): it is left alone, and ship does not trust it.
        with open(path, "rb") as f:
            if f.read() != data:
                raise CannotRun("another session changed the file meanwhile; its content was left as it is")
        reopen_clash(path, st, before)
        if not staged:
            raise CannotRun("git add failed; the file was put back")
        raise CannotRun("what git staged is not what was checked; the clash was put back")
    return blob


def run(path):
    st = stages(path)
    if 2 not in st or 3 not in st:
        raise CannotRun(f"{path} is not in a two-sided clash")
    if 1 not in st:
        raise Refuse("there is no common ancestor")
    modes = {m for m, _, _ in st.values()}
    if len(modes) != 1 or not modes.issubset({"100644", "100755"}) or os.path.islink(path):
        raise Refuse("the file's type or mode differs between the sides")
    blobs = {"base": st[1][1], "main": st[2][1], "the branch": st[3][1]}
    try:
        texts = {k: v.decode("utf-8") for k, v in blobs.items()}
    except UnicodeDecodeError:
        raise Refuse("one side is not UTF-8 text")
    docs = {k: parse(v, k) for k, v in texts.items()}

    marked, _ = merge_text(blobs["base"], blobs["main"], blobs["the branch"])
    result, clashes = resolve_clashes(marked)
    if os.environ.get("MANIFEST_MERGE_TEST_CORRUPT") == "1":
        keep = result.splitlines(keepends=True)
        del keep[max(i for i, x in enumerate(keep) if VERSION_LINE.match(x) and x.endswith(",\n"))]
        result = "".join(keep)

    texts["the result"] = result
    docs["the result"] = parse(result, "the result")
    check_result(docs, texts)

    blob = replace_and_stage(path, result.encode("utf-8"), modes.pop(), st)
    print(f"blob {blob}")
    print(f"manifest-merge: resolved {path}, kept every version from both sides "
          f"({clashes} clash{'' if clashes == 1 else 'es'})")
    return 0


def say(e):
    # A reason can name a key from the file; keep redirect characters out of it.
    print(f"manifest-merge: {re.sub(r'[^ -~]|[<>|]', '?', str(e))}; left for a person")


def main(argv):
    if len(argv) != 2:
        print("manifest-merge: usage: manifest-merge.py PATH")
        return 2
    try:
        return run(argv[1])
    except Refuse as e:
        say(e)
        return 1
    except CannotRun as e:
        say(e)
        return 2


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except Exception as e:  # git-ops relays this output; a traceback would carry < and >
        print(f"manifest-merge: could not run ({type(e).__name__}); left for a person")
        sys.exit(2)
