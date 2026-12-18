#!/usr/bin/env bash
# scripts/check-fn-deno-json.sh — every edge function folder carries the standard deno.json (P1886)
#
#   scripts/check-fn-deno-json.sh            check the git INDEX (what the next commit records)
#   scripts/check-fn-deno-json.sh --tree     check the working tree instead
#
# Why: each function resolves its bare imports (`@supabase/supabase-js`, `jose`) through its own
# deno.json, which points at the shared supabase/functions/deno.json and deno.lock. The server-side
# deploy bundler does not fall back to the shared file, so a function without one fails only at the
# prod deploy ("Relative import path ... not prefixed"), while the local deno check falls back and
# passes. The deploy builds from a clone of the commit, so the default reads the index, not the disk.
#
# A function folder is any directory directly under supabase/functions/ whose name does not start
# with `_` (the set scripts/test-p1563-edge-lock.sh check 1 uses). Each needs a deno.json with
# importMap "../deno.json" and lock "../deno.lock", and the shared deno.json and deno.lock must exist
# in the same source. A tree where neither the shared map nor any function map exists predates
# P1563 and is left alone.
#
# Exit 0 all good, 1 a folder or shared file fails, 2 the check could not run.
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
mode = sys.argv[1]
FN = "supabase/functions"

if mode == "index":
    out = subprocess.run(["git", "-c", "core.quotePath=false", "ls-files", "-z", "--", FN],
                         capture_output=True, check=True).stdout.decode()
    paths = [p for p in out.split("\0") if p]
    def read_all(wanted):
        # one `git cat-file --batch` for every blob we need
        q = "".join(":" + w + "\n" for w in wanted).encode()
        raw = subprocess.run(["git", "cat-file", "--batch"], input=q, capture_output=True, check=True).stdout
        res, i = {}, 0
        for w in wanted:
            nl = raw.index(b"\n", i); head = raw[i:nl].decode(); i = nl + 1
            if head.endswith(" missing"):
                res[w] = None; continue
            size = int(head.split()[-1]); res[w] = raw[i:i + size].decode("utf-8", "replace"); i += size + 1
        return res
else:
    paths = []
    for dp, dn, fn in os.walk(FN):
        paths += [os.path.join(dp, f) for f in fn]
    def read_all(wanted):
        res = {}
        for w in wanted:
            try:
                with open(w, encoding="utf-8") as fh: res[w] = fh.read()
            except (FileNotFoundError, NotADirectoryError):
                res[w] = None
        return res

dirs = sorted({p.split("/")[2] for p in paths if p.count("/") >= 3 and not p.split("/")[2].startswith("_")})
wanted = [f"{FN}/deno.json", f"{FN}/deno.lock"] + [f"{FN}/{d}/deno.json" for d in dirs]
got = read_all(wanted)

if got[f"{FN}/deno.json"] is None and all(got[f"{FN}/{d}/deno.json"] is None for d in dirs):
    print(f"check-fn-deno-json: no shared or per-function deno.json ({mode}), pre-P1563 tree, nothing to check")
    sys.exit(0)

bad = []
for shared in (f"{FN}/deno.json", f"{FN}/deno.lock"):
    if got[shared] is None: bad.append(f"{shared}(missing)")
for d in dirs:
    c = got[f"{FN}/{d}/deno.json"]
    if c is None: bad.append(f"{FN}/{d}(missing)"); continue
    try:
        j = json.loads(c)
        ok = isinstance(j, dict) and j.get("importMap") == "../deno.json" and j.get("lock") == "../deno.lock"
    except ValueError:
        ok = False
    if not ok: bad.append(f"{FN}/{d}(not-standard)")

if bad:
    print(f"edge function deno.json check failed ({mode}): " + " ".join(bad))
    print('  Each function folder needs {"importMap": "../deno.json", "lock": "../deno.lock"} (copy any sibling\'s) and must be staged.')
    sys.exit(1)
sys.exit(0)
PY
