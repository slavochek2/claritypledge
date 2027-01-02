#!/bin/bash
# scripts/check-prod-deploy.sh — P1211, P1990: is <sha> what claritypledge.com serves right now?
#
# /push step 6 (and step 2.5, for an overdue coupled migration) must never apply a client-breaking
# migration while the OLD bundle is still being served (Gemini F5).
#
#   live   = the production page itself names <sha> in its <meta name="sentry-release"> tag, which the
#            build stamps with the commit (scripts/cloudflare/build.sh). Nothing else counts as live.
#   failed = Cloudflare's newest build of <sha> ended without success. /push promotes the commit it tested on
#            a staging branch, and Cloudflare's check-run does not say which branch it built (seen on two real
#            staging builds, 2027-01-02: same name, same link form). So "built" never means live, and --since
#            keeps an earlier staging failure from counting as a failed deploy.
#
# Usage: check-prod-deploy.sh --sha <sha> [--since <unix-epoch>] [--wait <seconds>]
#   --since  ignore builds started before this moment when looking for a failure (default: no lower bound).
#            It does not apply to "live": a page serving <sha> is serving <sha>, whenever it was built.
#   --wait   poll until live/failed or this many seconds pass (default 0 = once).
#
# Exit: 0 live · 1 the production build failed · 2 not live yet (timed out, another commit is served, or
#   nothing could be read — never read that as "failed", never as "live").
#
# Public repo: reads work unauthenticated (60 requests/hour). A token from `gh auth token` is used when
# available, and only for GitHub. Nothing here writes anything.

set -u

SHA=""; SINCE=0; WAIT=0; CANARY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --sha)   shift; SHA="${1:-}" ;;
    --since) shift; SINCE="${1:-0}" ;;
    --wait)  shift; WAIT="${1:-0}" ;;
    --canary) CANARY=1 ;;
    *) echo "check-prod-deploy: unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
echo "$SHA" | grep -qE '^[0-9a-f]{40}$' || { echo "check-prod-deploy: --sha must be a full 40-char sha" >&2; exit 2; }

SLUG=$(git remote get-url origin 2>/dev/null | sed -E 's#^.*github\.com[:/]##; s#\.git$##')
echo "$SLUG" | grep -qE '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' || { echo "check-prod-deploy: cannot derive owner/repo from origin" >&2; exit 2; }
API="${CHECK_PROD_DEPLOY_API:-https://api.github.com}"
SITE="${CHECK_PROD_DEPLOY_SITE:-https://claritypledge.com}"
# A leftover test setting must never answer for production: overrides count only with --canary, which /push never passes.
if [ "$CANARY" = 0 ] && [ -n "${CHECK_PROD_DEPLOY_API:-}${CHECK_PROD_DEPLOY_SITE:-}" ]; then
  echo "check-prod-deploy: CHECK_PROD_DEPLOY_API/SITE are set but --canary was not given; unset them" >&2; exit 2
fi
# The overrides exist for the hermetic canary only. They may point at localhost and nowhere
# else — otherwise any endpoint could answer "live" for step 2.5 / step 6 (Codex impl #6).
case "$API" in
  https://api.github.com|http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "check-prod-deploy: CHECK_PROD_DEPLOY_API may only point at localhost (got: $API)" >&2; exit 2 ;;
esac
case "$SITE" in
  https://claritypledge.com|http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "check-prod-deploy: CHECK_PROD_DEPLOY_SITE may only point at localhost (got: $SITE)" >&2; exit 2 ;;
esac
TOKEN=$(gh auth token 2>/dev/null || true)

served_sha() { # the commit the production page names; empty when unreadable or unnamed. Only a 200 counts.
  local out
  out=$(curl -s --max-time 30 -H 'Cache-Control: no-cache' -w $'\n%{http_code}' "$SITE/") || return 0
  [ "$(printf '%s\n' "$out" | tail -n1)" = "200" ] || return 0
  printf '%s\n' "$out" | python3 -c '
import sys
from html.parser import HTMLParser
found = []
class P(HTMLParser):
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta" and a.get("name") == "sentry-release":
            found.append(a.get("content") or "")
P().feed(sys.stdin.read())
print(found[0] if len(found) == 1 else "")
'
}

get() { # get <path> — body on stdout, non-zero on transport/HTTP failure
  local out code
  if [ -n "$TOKEN" ]; then
    out=$(curl -s --max-time 30 -w $'\n%{http_code}' -H @<(printf 'Authorization: Bearer %s\n' "$TOKEN") \
      -H "Accept: application/vnd.github+json" "$API$1") || return 1
  else
    out=$(curl -s --max-time 30 -w $'\n%{http_code}' -H "Accept: application/vnd.github+json" "$API$1") || return 1
  fi
  code=$(printf '%s\n' "$out" | tail -n1)
  [ "$code" = "200" ] || { echo "check-prod-deploy: HTTP $code for $1" >&2; return 1; }
  printf '%s\n' "$out" | sed '$d'
}

build_state() { # "failed <how it ended> <address>" | built | pending | none ; non-zero = API unreadable
  local runs
  runs=$(get "/repos/$SLUG/commits/$SHA/check-runs?check_name=Workers%20Builds%3A%20claritypledge&filter=all&per_page=100") || return 1
  python3 -c '
import datetime, json, sys
since = int(sys.argv[1]); best = None; queued = False
for r in json.loads(sys.stdin.read()).get("check_runs", []):
    if (r.get("app") or {}).get("slug") != "cloudflare-workers-and-pages" or r.get("name") != "Workers Builds: claritypledge":
        continue
    if not r.get("started_at"):  # not started yet, so newer than every build that has
        queued = queued or r.get("status") != "completed"
        continue
    t = datetime.datetime.strptime(r["started_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()
    if t >= since and (best is None or (r["started_at"], r["id"]) > (best["started_at"], best["id"])):
        best = r
if queued:
    print("pending")
elif best is None:
    print("none")
elif best.get("status") != "completed":
    print("pending")
else:
    print("built" if best.get("conclusion") == "success" else "failed %s %s" % (best.get("conclusion"), best.get("details_url") or "no-address"))
' "$SINCE" <<< "$runs"
}

DEADLINE=$(( $(date +%s) + WAIT ))
while :; do
  SERVED=$(served_sha)
  if [ "$SERVED" = "$SHA" ]; then echo "check-prod-deploy: ${SHA:0:12} is live on Production."; exit 0; fi
  STATE=$(build_state) || STATE="unreadable"
  case "$STATE" in "failed "*)
    read -r _ ENDED ADDRESS <<< "$STATE"
    echo "check-prod-deploy: ${SHA:0:12}'s newest Cloudflare build did not succeed ($ENDED) — do not apply coupled migrations. Its log: $ADDRESS" >&2; exit 1 ;;
  esac
  if [ "$(date +%s)" -ge "$DEADLINE" ]; then
    echo "check-prod-deploy: ${SHA:0:12} not live (build: $STATE, the page serves: ${SERVED:-unknown}) — NOT a failure verdict, and NOT live." >&2
    exit 2
  fi
  sleep 15
done
