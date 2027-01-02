#!/bin/bash
# scripts/test-check-prod-deploy.sh — hermetic canary for scripts/check-prod-deploy.sh (P1211).
#
# A local fake (python, 127.0.0.1) plays both GitHub's check-runs API and the production page. Proves the helper
# says "live" ONLY when the page itself names the sha, "failed" ONLY for Cloudflare's newest build of it,
# and that everything else (staging build green, other app, pending, unreadable, 402) exits 2, never 0 and never 1.

# A hook exports GIT_DIR; without this the scratch-repo writes below land in the parent repo.
. "$(dirname "${BASH_SOURCE[0]}")/lib/scrub-git-env.sh" || exit 1

set -u
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMPROOT=$(mktemp -d "${TMPDIR:-/tmp}/test-prod-deploy.XXXXXX")
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  PASS  $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  FAIL  $1"; }

sha() { printf '%040d' "$1"; }   # deterministic 40-char "shas"
cat > "$TMPROOT/server.py" <<'PY'
import json, sys, http.server, urllib.parse
def S(n): return "%040d" % n
NAME = "Workers Builds: claritypledge"
def R(id, state, at="2026-09-18T08:41:25Z", slug="cloudflare-workers-and-pages", name=NAME):
    return dict(id=id, name=name, app={"slug": slug}, started_at=at, details_url=f"https://dash.cloudflare.com/a/workers/services/view/claritypledge/production/builds/{id}",
                status="in_progress" if state is None else "completed", conclusion=state)
RUNS = {
  S(2): [R(1, "failure")],
  S(3): [R(1, "success", "2026-09-18T08:00:00Z")],
  S(4): [R(1, "failure", "2026-09-18T08:00:00Z"), R(2, "success", "2026-09-18T09:00:00Z")],
  S(5): [R(1, None)],
  S(6): [R(1, "success", "2026-09-18T08:00:00Z"), R(2, "failure", "2026-09-18T09:00:00Z")],
  S(7): [R(1, "failure", "2026-09-18T08:00:00Z"), R(2, None, "2026-09-18T09:00:00Z")],
  S(8): [R(1, "failure", slug="github-actions")],
  S(9): [R(1, "success")],
  S(10): [R(1, "failure", name="Workers Builds: other-site")],
  S(13): [R(1, "failure", "2026-09-18T08:00:00Z"), R(2, "cancelled", "2026-09-18T09:00:00Z")],
  S(12): [R(1, "failure", "2026-09-18T08:00:00Z"), R(2, None, None)],
}
meta = lambda s: f'<html><head><meta name="sentry-release" content="{s}"></head></html>'
PAGES = {"live": (200, meta(S(1))), "none": (200, "<html><head></head></html>"), "paused": (402, meta(S(1))),
         "text": (200, f"<html><body>sentry-release {S(1)}</body></html>"), "two": (200, meta(S(1)) + meta(S(1)))}
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        parts = urllib.parse.urlparse(self.path).path.strip("/").split("/")
        if parts[0] == "site":
            code, page = PAGES[parts[1]]
            self.send_response(code); self.end_headers(); self.wfile.write(page.encode()); return
        if parts[-1] != "check-runs" or parts[-2] == S(99):
            self.send_response(500); self.end_headers(); self.wfile.write(b"{}"); return
        self.send_response(200); self.end_headers(); self.wfile.write(json.dumps({"check_runs": RUNS.get(parts[-2], [])}).encode())
srv = http.server.HTTPServer(("127.0.0.1", 0), H)
open(sys.argv[1], "w").write(str(srv.server_address[1]))
srv.serve_forever()
PY
python3 "$TMPROOT/server.py" "$TMPROOT/port" &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -rf "$TMPROOT"' EXIT
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$TMPROOT/port" ] && break; sleep 0.3; done
PORT=$(cat "$TMPROOT/port")

mkdir -p "$TMPROOT/stubs" "$TMPROOT/repo"
printf '#!/bin/bash\nexit 1\n' > "$TMPROOT/stubs/gh"; chmod +x "$TMPROOT/stubs/gh"
git -C "$TMPROOT/repo" init -q && git -C "$TMPROOT/repo" remote add origin https://github.com/o/r.git

PAGE=live; CANARY=--canary
run() { (cd "$TMPROOT/repo" && PATH="$TMPROOT/stubs:$PATH" CHECK_PROD_DEPLOY_API="http://127.0.0.1:$PORT" \
          CHECK_PROD_DEPLOY_SITE="http://127.0.0.1:$PORT/site/$PAGE" \
          bash "$REPO_ROOT/scripts/check-prod-deploy.sh" $CANARY "$@" > "$TMPROOT/out" 2>&1); RC=$?; }
expect() { [ "$RC" -eq "$2" ] && ok "$1 (exit $RC)" || bad "$1 — expected $2, got $RC"; }

AFTER=$(python3 -c 'import datetime;print(int(datetime.datetime(2026,9,18,8,45,tzinfo=datetime.timezone.utc).timestamp()))')
run --sha "$(sha 1)";                  expect "the page names the sha"                                   0
run --sha "$(sha 1)" --since "$AFTER"; expect "the page names the sha, --since does not matter"          0
PAGE=paused; run --sha "$(sha 1)";     expect "the page names the sha but answers 402"                   2
PAGE=text;   run --sha "$(sha 1)";     expect "the sha appears in the page text, not in the tag"         2
PAGE=two;    run --sha "$(sha 1)";     expect "two release tags is not an answer"                        2
PAGE=none;   run --sha "$(sha 1)";     expect "a page with no release tag"                               2
PAGE=live
run --sha "$(sha 2)";                  expect "production build failed"                                  1
run --sha "$(sha 2)" --since "$AFTER"; expect "control: the same failure, but from before --since"      2
run --sha "$(sha 3)";                  expect "only the staging build is green"                          2
run --sha "$(sha 4)" --since "$AFTER"; expect "staging build failed, the later build succeeded"         2
run --sha "$(sha 5)";                  expect "production build running"                                 2
run --sha "$(sha 6)";                  expect "newest production build failed, older one succeeded"      1
run --sha "$(sha 7)";                  expect "newest production build running, older one failed"        2
run --sha "$(sha 8)";                  expect "a failure posted by another app"                          2
run --sha "$(sha 9)";                  expect "production built, page still serves another commit"       2
run --sha "$(sha 10)";                 expect "another project's failed build"                           2
run --sha "$(sha 11)";                 expect "no build at all"                                          2
run --sha "$(sha 12)";                 expect "a newer build is queued and has no start time yet"        2
run --sha "$(sha 13)"; grep -q "(cancelled).*/builds/2$" "$TMPROOT/out" || RC=99
                                       expect "a cancelled build is named so, with its own address"      1
run --sha "$(sha 99)";                 expect "API HTTP 500 is not-live, not failed"                     2
CANARY=""; run --sha "$(sha 1)";       expect "leftover test settings without --canary never say live"     2; CANARY=--canary
run --sha "abc";                       expect "malformed sha"                                            2
for v in CHECK_PROD_DEPLOY_API CHECK_PROD_DEPLOY_SITE; do
  OUT=$(cd "$TMPROOT/repo" && PATH="$TMPROOT/stubs:$PATH" env "$v=https://evil.example" \
    bash "$REPO_ROOT/scripts/check-prod-deploy.sh" --canary --sha "$(sha 1)" 2>&1); RC=$?
  case "$OUT" in *"$v may only point at localhost"*) ;; *) RC=99 ;; esac
  expect "$v to a non-local host is refused"                                                             2
done

echo ""
echo "test-check-prod-deploy: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
