#!/usr/bin/env bash
#
# check-open-reports.sh — P1763
#
# Prints how many reports are open and how many whole days are left, out of 7, on the oldest one.
# Nothing else: never an id, a name, a reporter, a reason or any text. The reports table holds
# people's words and this repo is public, so the two numbers are all this script ever selects.
#
# Read-only: one SELECT through the scoped `Database: Read` token (same credential and endpoint as
# check-stranded-signups.sh, P1214/P1316). No fallback to a stronger credential.
#
# stdout (always one line, safe to publish):
#   open_reports=<N> oldest_days_left=<D>      D is a whole number, 0 or negative once overdue;
#                                              "none" when N is 0
#   open_reports_error=<code>                  the check could not run (exit 2)
#
# Exit codes:
#   0  no report is open
#   1  at least one report is open (the condition worth an email)
#   2  could not run (missing credential, query refused, role cannot see all rows, unparseable
#      reply). Never confused with "zero open": a check that cannot read must not report clean.
#
# DAYS_LIMIT (default 7) is the founder's decision window (2026-12-03).
#
# Test hooks: REPORTS_ENV_FILE points at a different env file (the tests use an empty one).

set -euo pipefail

DAYS_LIMIT="${DAYS_LIMIT:-7}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${REPORTS_ENV_FILE:-$REPO_ROOT/.env.local}"

env_value() {
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^${1}=//p" "$ENV_FILE" \
    | tail -n 1 \
    | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# Reason codes are fixed strings with no user data, so they can be published verbatim.
cannot_run() {
  printf 'open_reports_error=%s\n' "$1"
  exit 2
}

if ! command -v jq >/dev/null 2>&1; then
  echo "check-open-reports: jq is required but not installed." >&2
  cannot_run jq_not_installed
fi

case "$DAYS_LIMIT" in
  ''|*[!0-9]*) cannot_run bad_days_limit ;;
esac

PROD_URL="${PROD_SUPABASE_URL:-$(env_value PROD_SUPABASE_URL)}"
PROD_URL="${PROD_URL:-https://besjtuodziykmjidubzw.supabase.co}"
PROD_REF="${PROD_SUPABASE_REF:-$(printf '%s' "$PROD_URL" | sed -E 's|https://([a-z0-9]+)\..*|\1|')}"

RO_TOKEN="${SUPABASE_READONLY_TOKEN:-$(env_value SUPABASE_READONLY_TOKEN)}"
if [ -z "$RO_TOKEN" ]; then
  echo "check-open-reports: SUPABASE_READONLY_TOKEN is not set. This is NOT a clean result." >&2
  cannot_run missing_credential
fi

# rolbypassrls travels in the same request: public.reports has row rules and no policy a reader
# could pass, so a role that does not bypass them would count 0 rows and read as "nothing open".
# Aggregates only: count(*) and the age of the oldest open row, in whole days, computed in the
# database so no timestamp is parsed here.
sql="SELECT (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass,
  count(*) AS open_reports,
  floor(extract(epoch FROM now() - min(created_at)) / 86400)::int AS oldest_age_days
  FROM public.reports WHERE status = 'open'"

# The token goes in a header read from a process substitution, never in argv (ps).
raw="$(jq -cn --arg q "$sql" '{query: $q}' | curl -sS -f --connect-timeout 10 --max-time 60 -X POST \
  "https://api.supabase.com/v1/projects/${PROD_REF}/database/query/read-only" \
  -H @<(printf 'Authorization: Bearer %s\n' "$RO_TOKEN") \
  -H 'Content-Type: application/json' \
  --data-binary @- 2>&1)" || {
  # The curl error text can echo the response body; it is dropped here, not forwarded.
  echo "check-open-reports: the read-only query failed." >&2
  cannot_run readonly_query_failed
}

# Exactly one row, with the three expected fields and the right types. Anything else is a reply we
# do not understand, and not understanding must not look like zero.
shape_ok="$(printf '%s' "$raw" | jq -r '
  if (type == "array" and length == 1
      and (.[0].bypass | type) == "boolean"
      and (.[0].open_reports | type) == "number" and (.[0].open_reports >= 0)
      and (.[0].open_reports == (.[0].open_reports | floor))
      and (((.[0].oldest_age_days | type) == "number" and (.[0].oldest_age_days == (.[0].oldest_age_days | floor)))
           or ((.[0].oldest_age_days == null) and .[0].open_reports == 0)))
  then "yes" else "no" end' 2>/dev/null || echo no)"
[ "$shape_ok" = "yes" ] || cannot_run unparseable_api_response

if [ "$(printf '%s' "$raw" | jq -r '.[0].bypass')" != "true" ]; then
  echo "check-open-reports: the read-only role does not bypass row rules." >&2
  cannot_run readonly_role_cannot_see_all_rows
fi

count="$(printf '%s' "$raw" | jq -r '.[0].open_reports')"
if [ "$count" -eq 0 ]; then
  echo "open_reports=0 oldest_days_left=none"
  exit 0
fi

age="$(printf '%s' "$raw" | jq -r '.[0].oldest_age_days')"
echo "open_reports=${count} oldest_days_left=$((DAYS_LIMIT - age))"
exit 1
