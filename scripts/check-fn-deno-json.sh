#!/usr/bin/env bash
# scripts/check-fn-deno-json.sh — every edge function folder carries the standard deno.json (P1886)
#
#   scripts/check-fn-deno-json.sh            check the git INDEX (what the next commit records)
#   scripts/check-fn-deno-json.sh --tree     check the working tree instead (no HEAD comparison)
#
# Why: each function resolves its bare imports (`@supabase/supabase-js`, `jose`) through its own
# deno.json, which points at the shared supabase/functions/deno.json and deno.lock. The server-side
# deploy bundler does not fall back to the shared file, so a function without one fails only at the
# prod deploy ("Relative import path ... not prefixed"), while the local deno check falls back and
# passes. The deploy builds from a clone of the commit, so the default reads the index, not the disk.
#
# The rule: the shared deno.json (valid JSON with a non-empty "imports" object) and deno.lock exist, and every
# folder directly under supabase/functions/ whose name starts with neither `_` nor `.` has a deno.json
# that is exactly {"importMap": "../deno.json", "lock": "../deno.lock"}. Extra keys are refused:
# with "imports" or "scopes" present, Deno ignores "importMap".
#
# In index mode a problem the index shares with HEAD is INHERITED: the branch had it before this
# commit (a branch cut before a fix landed on main). It is reported and exits 3, which the hook treats
# as a warning, so such a branch can still commit; the remedy is to rebase onto main. A problem the
# index has and HEAD does not is INTRODUCED by this commit: exit 1, the hook refuses the commit.
#
# Exit 0 all good, 1 a problem introduced, 2 the check could not run, 3 only inherited problems.
set -uo pipefail
case "${1:-}" in
  "") MODE=index ;;
  --tree) MODE=tree ;;
  *) echo "usage: scripts/check-fn-deno-json.sh [--tree]" >&2; exit 2 ;;
esac
command -v python3 >/dev/null 2>&1 || { echo "check-fn-deno-json: python3 not found, check not run" >&2; exit 2; }
ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "check-fn-deno-json: not a git checkout" >&2; exit 2; }
cd "$ROOT" || exit 2
exec python3 - "$MODE" <<'PY'
import json, os, subprocess, sys

FN = "supabase/functions"
STANDARD = {"importMap": "../deno.json", "lock": "../deno.lock"}

def git(*args, input=None):
    return subprocess.run(["git", *args], input=input, capture_output=True, check=True).stdout

def dec(b):
    return b.decode("utf-8", "surrogateescape")

def batch(prefix, wanted):
    """Read blobs `<prefix><path>` with one `git cat-file --batch`; None when absent."""
    raw = git("cat-file", "--batch", input="".join(prefix + w + "\n" for w in wanted).encode("utf-8", "surrogateescape"))
    res, i = {}, 0
    for w in wanted:
        nl = raw.index(b"\n", i); head = dec(raw[i:nl]); i = nl + 1
        parts = head.split()
        if head.endswith(" missing") or len(parts) != 3 or parts[1] != "blob":
            res[w] = None; continue
        size = int(parts[2]); res[w] = dec(raw[i:i + size]); i += size + 1
    return res

def folders(paths):
    out = set()
    for p in paths:
        seg = p.split("/")
        if len(seg) >= 4 and not seg[2].startswith(("_", ".")):
            out.add(seg[2])
    return sorted(out)

def problems(dirs, got):
    bad = set()
    shared = got.get(f"{FN}/deno.json")
    if shared is None:
        bad.add(f"{FN}/deno.json(missing)")
    else:
        try:
            imports = json.loads(shared).get("imports")
            ok = isinstance(imports, dict) and len(imports) > 0
        except (ValueError, AttributeError):
            ok = False
        if not ok: bad.add(f"{FN}/deno.json(invalid: no imports map)")
    if got.get(f"{FN}/deno.lock") is None:
        bad.add(f"{FN}/deno.lock(missing)")
    for d in dirs:
        if any(ch in d for ch in "\n\r"):  # cat-file requests are newline-framed; such a name cannot be read safely
            bad.add(f"{FN}/{d!r}(unsupported folder name)"); continue
        c = got.get(f"{FN}/{d}/deno.json")
        if c is None:
            bad.add(f"{FN}/{d}(missing deno.json)"); continue
        try:
            ok = json.loads(c) == STANDARD
        except ValueError:
            ok = False
        if not ok: bad.add(f"{FN}/{d}(deno.json is not the standard one)")
    return bad

def wanted_for(dirs):
    return [f"{FN}/deno.json", f"{FN}/deno.lock"] + [f"{FN}/{d}/deno.json" for d in dirs if not any(ch in d for ch in "\n\r")]

def main(mode):
    if mode == "tree":
        dirs = sorted(n for n in os.listdir(FN) if os.path.isdir(os.path.join(FN, n)) and not n.startswith(("_", "."))) if os.path.isdir(FN) else []
        got = {}
        for w in wanted_for(dirs):
            try:
                with open(w, encoding="utf-8", errors="surrogateescape") as fh: got[w] = fh.read()
            except OSError:
                got[w] = None
        new, inherited = problems(dirs, got), set()
    else:
        idx_paths = [dec(p) for p in git("-c", "core.quotePath=false", "ls-files", "-z", "--", FN).split(b"\0") if p]
        dirs = folders(idx_paths)
        idx = problems(dirs, batch(":", wanted_for(dirs)))
        if subprocess.run(["git", "rev-parse", "-q", "--verify", "HEAD^{commit}"], capture_output=True).returncode == 0:
            head_paths = [dec(p) for p in git("-c", "core.quotePath=false", "ls-tree", "-r", "-z", "--name-only", "HEAD", "--", FN).split(b"\0") if p]
            hdirs = folders(head_paths)
            hprob = problems(hdirs, batch("HEAD:", wanted_for(hdirs)))
        else:
            hprob = set()
        new, inherited = idx - hprob, idx & hprob
    if new:
        print(f"edge function deno.json check failed ({mode}): " + " ".join(sorted(new)))
        print('  Each function folder needs exactly {"importMap": "../deno.json", "lock": "../deno.lock"} (copy any sibling\'s) and must be staged.')
    if inherited:
        print("edge function deno.json problems this branch already had before this commit: " + " ".join(sorted(inherited)))
        print("  Not caused by this commit. Rebase onto main to pick up the fix.")
    return 1 if new else 3 if inherited else 0

try:
    sys.exit(main(sys.argv[1]))
except SystemExit:
    raise
except Exception as e:  # could not run: never reported as a refusal
    print(f"check-fn-deno-json: check not run ({type(e).__name__}: {e})", file=sys.stderr)
    sys.exit(2)
PY
