#!/usr/bin/env bash
#
# check-stranded-signups.sh — P1257
#
# Finds people who started signup and never got in: an auth user whose
# email_confirmed_at is still NULL more than GRACE_HOURS after they were created.
#
# WHY THIS EXISTS. Someone tried to register for an event three times and never got
# in. Every send was accepted by the receiving mail server, so nothing in our stack
# looked wrong: the provider showed Sent -> Delivered, Supabase showed the user row,
# and the UI had shown a green "Check Your Email" screen. The mail was simply never
# found — it was in Junk with its links disabled. We only learned about it because
# they told the founder in person, and by then the provider's 7-day log retention had
# already erased six older cases beyond recovery.
#
# So this check does not test whether mail was ACCEPTED — that signal is what misled
# everyone. It tests the only thing that actually matters: did the person get in.
#
# PRIVACY — the reason this does not open a GitHub issue like the other gates do.
# The rows here are user email addresses and this repo is public (AGPL-3.0). All six
# existing scheduled gates alert by opening a GitHub issue; this one must never do
# that. The split: stdout carries a COUNT and nothing else, which is safe to publish
# and is what CI reports. Addresses are written only to a gitignored file under
# .private/, and only when --emails is passed on a human's own machine.
#
# Exit codes:
#   0  nothing stranded in the window
#   1  at least one stranded signup (the alerting condition)
#   2  could not run the check (missing credentials, API error) — never confused
#      with "found nothing", because a check that cannot run must not report clean
#
# Usage:
#   ./scripts/check-stranded-signups.sh                # count only
#   ./scripts/check-stranded-signups.sh --emails       # also write addresses to .private/
#
# HANDLED PEOPLE. Once someone has been followed up with, add their auth user id (a UUID,
# never an address) to scripts/stranded-signups-ack.txt, one per line, "#" for comments.
# They are then left out of the count, so the alert stops re-raising a person who has
# already been dealt with. Ids are not PII, which is why the file may live in this public
# repo. An id that no longer matches anyone stranded is harmless and may be left in.
#   GRACE_HOURS=48 WINDOW_DAYS=14 ./scripts/check-stranded-signups.sh

set -euo pipefail

# WINDOW_DAYS is deliberately narrow, and the consequence is worth stating: a person who
# signs up and never confirms shows up for roughly WINDOW_DAYS minus GRACE_HOURS, then
# ages out of the count silently. Widening it is not the fix — a wide window re-includes
# every historical abandonment and the check would alert forever, which is how a monitor
# stops being read. Persistence is meant to come from the alert, not from this window:
# the scheduled workflow opens ONE issue and appends to it, so a fired alert stays open
# after the row leaves the window. Until that workflow ships, this script is manual and
# has no long-tail escalation — do not assume an unreported stranded signup was seen.
GRACE_HOURS="${GRACE_HOURS:-24}"
WINDOW_DAYS="${WINDOW_DAYS:-7}"
WRITE_EMAILS=0
[ "${1:-}" = "--emails" ] && WRITE_EMAILS=1

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Credentials come from .env.local (gitignored) locally, or the environment in CI.
#
# Read the two keys BY NAME rather than sourcing the file. `set -a; . .env.local`
# executes it as shell, so any value containing shell metacharacters is a syntax
# error that kills the script — .env.local carries at least one such value today,
# and the failure surfaced as a bare "syntax error near unexpected token `('"
# with no hint that the env file was the cause.
env_value() {
  [ -f "$REPO_ROOT/.env.local" ] || return 0
  sed -n "s/^${1}=//p" "$REPO_ROOT/.env.local" \
    | tail -n 1 \
    | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# Exit-2 means "the check could not run", which is NOT a clean result. The reason has
# always been printed to stderr — but the CI caller drops stderr on purpose (it can carry
# user email addresses and the repo is public), so for three days the only signal that
# reached anyone was an issue body that GUESSED at the cause: "usually the prod
# service-role secret is missing or was rotated". Nobody could tell which of the five
# exit-2 paths had fired.
#
# So each one also emits a REASON CODE on stdout. Codes are fixed strings chosen to carry
# no user data, no addresses and no key material, which is what makes them safe to publish
# into a public GitHub issue verbatim. Never interpolate $response, an email, or a key into
# one. Separator is `=` and never a shell redirect character (.claude/rules/shell-safety.md).
cannot_run() {
  printf 'stranded_check_error=%s\n' "$1"
  exit 2
}

PROD_URL="${PROD_SUPABASE_URL:-$(env_value PROD_SUPABASE_URL)}"
PROD_URL="${PROD_URL:-https://besjtuodziykmjidubzw.supabase.co}"
PROD_REF="${PROD_SUPABASE_REF:-$(printf '%s' "$PROD_URL" | sed -E 's|https://([a-z0-9]+)\..*|\1|')}"

if ! command -v jq >/dev/null 2>&1; then
  echo "check-stranded-signups: jq is required but not installed." >&2
  cannot_run jq_not_installed
fi

# CREDENTIAL (P1214, P1316). This check only READS auth.users, so it holds only the scoped
# `Database: Read` token. Measured 2026-09-15: that token runs as supabase_read_only_user,
# which bypasses RLS and reads auth.users in full.
#
# There is no master-key fallback. It existed while the CI secret was being provisioned and
# was removed once a scheduled run reported `credential=scoped-read-only` (2026-09-15). A
# missing or failing scoped token is exit 2 — never a retry on a stronger credential. The
# stdout summary still names the credential, so the issue body shows what the run held.
RO_TOKEN="${SUPABASE_READONLY_TOKEN:-$(env_value SUPABASE_READONLY_TOKEN)}"
CREDENTIAL=""

if [ -n "$RO_TOKEN" ]; then
  CREDENTIAL="scoped-read-only"
  # Shaped like the GoTrue admin response ({"users":[...]}) so the filter below is shared.
  # created_at is rendered with fractional seconds and a Z, the exact GoTrue shape the
  # `ts` helper was written for; Postgres' native "+00:00" offset would fail to parse.
  # rolbypassrls travels in the same request: without it every count over auth.users
  # could shrink silently, and a shrunk count reads as "nobody is stranded".
  sql="SELECT (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass,
    json_build_object('users', coalesce(json_agg(json_build_object(
      'id', id,
      'email', coalesce(nullif(email, ''), nullif(email_change, '')),
      'is_anonymous', coalesce(is_anonymous, false),
      'pending_email', coalesce(email_change, '') <> '',
      'created_at', to_char(CASE WHEN is_anonymous THEN coalesce(email_change_sent_at, created_at) ELSE created_at END AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"'),
      'email_confirmed_at', email_confirmed_at)), '[]'::json)) AS r
    FROM auth.users"
  # The token goes in a header read from a process substitution, never in argv (ps).
  raw="$(jq -cn --arg q "$sql" '{query: $q}' | curl -sS -f -X POST \
    "https://api.supabase.com/v1/projects/${PROD_REF}/database/query/read-only" \
    -H @<(printf 'Authorization: Bearer %s\n' "$RO_TOKEN") \
    -H 'Content-Type: application/json' \
    --data-binary @- 2>&1)" || {
    echo "check-stranded-signups: read-only query failed (NOT retried on the master key):" >&2
    echo "$raw" >&2
    cannot_run readonly_query_failed
  }
  if [ "$(printf '%s' "$raw" | jq -r '.[0].bypass // false' 2>/dev/null)" != "true" ]; then
    echo "check-stranded-signups: the read-only role does not bypass RLS — the auth.users read would be incomplete." >&2
    cannot_run readonly_role_cannot_see_all_rows
  fi
  response="$(printf '%s' "$raw" | jq -c '.[0].r')" || cannot_run unparseable_api_response
else
  # No master-key fallback (P1316). CI proved the scoped token on 2026-09-15, so a missing
  # token is a broken check to report, never a reason to reach for a stronger credential.
  echo "check-stranded-signups: SUPABASE_READONLY_TOKEN is not set — cannot query auth users." >&2
  echo "This is NOT a clean result. Set SUPABASE_READONLY_TOKEN in .env.local (local) or as a secret (CI)." >&2
  cannot_run missing_credential
fi

# A signup is "stranded" when all of:
#   - email_confirmed_at is null   (never got in)
#   - not a plain meeting guest: a held account (P1809) is an anonymous user with no email,
#     so it has nothing to confirm. A guest who typed an email has it in email_change until
#     the link is opened; that person counts, timed from when the link was sent.
#   - created_at older than GRACE_HOURS (not simply mid-signup right now)
#   - created_at within WINDOW_DAYS (recent enough to still act on; without this
#     the count would include every historical abandonment and alert forever)
# Deliberately NOT filtered on last_sign_in_at: a person who never confirmed has
# never signed in, so that field adds nothing and would mask an odd row worth seeing.
#
# `ts` strips fractional seconds before parsing. GoTrue emits
# "2026-09-07T09:05:41.612817Z", which jq's fromdateiso8601 rejects outright — it
# accepts only whole seconds. The first version of this filter was validated against
# a hand-written fixture using whole-second timestamps, passed, and then failed on
# the first real row. Any fixture for this script must carry fractional seconds.
filter='
  def ts: sub("\\.[0-9]+";"") | fromdateiso8601;
  [ .users[]
    | select(.email_confirmed_at == null)
    | select((.is_anonymous // false | not) or (.pending_email // false))
    | select(.id as $i | ($ack | index($i)) | not)
    | select((.created_at | ts) < (now - ($grace | tonumber) * 3600))
    | select((.created_at | ts) > (now - ($window | tonumber) * 86400))
  ]'

# Handled people (see HANDLED PEOPLE above). Only UUID-shaped lines count, so a stray
# address or note pasted into the file can never be mistaken for an id.
ACK_FILE="${STRANDED_ACK_FILE:-$REPO_ROOT/scripts/stranded-signups-ack.txt}"
ack_json='[]'
if [ -f "$ACK_FILE" ]; then
  ack_json="$(sed 's/#.*//' "$ACK_FILE" | tr -d '[:blank:]\r' | tr 'A-F' 'a-f' \
    | grep -E '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' \
    | jq -R . | jq -sc . || true)"
  [ -n "$ack_json" ] || ack_json='[]'
fi

stranded="$(printf '%s' "$response" | jq --arg grace "$GRACE_HOURS" --arg window "$WINDOW_DAYS" --argjson ack "$ack_json" "$filter")" || {
  echo "check-stranded-signups: could not parse the auth API response." >&2
  cannot_run unparseable_api_response
}
count="$(printf '%s' "$stranded" | jq 'length')"

# The SQL path reads every row of auth.users in one query, so there is no page to
# truncate. (The paged GoTrue path, and its full-page guard, left with the master-key
# fallback in P1316.)
returned="$(printf '%s' "$response" | jq '.users | length')"

if [ "$WRITE_EMAILS" -eq 1 ]; then
  out_dir="$REPO_ROOT/.private/reports"
  mkdir -p "$out_dir"
  out_file="$out_dir/stranded-signups-$(date +%Y-%m-%d).json"
  printf '%s\n' "$stranded" | jq '[.[] | {id, email, created_at}]' > "$out_file"
  echo "Addresses written to ${out_file} (gitignored)." >&2
fi

# stdout is the publishable half: a count, never an address.
acked="$(printf '%s' "$ack_json" | jq 'length')"
echo "stranded_signups=${count} (ack_ids_listed=${acked}, grace=${GRACE_HOURS}h window=${WINDOW_DAYS}d of ${returned} users scanned, credential=${CREDENTIAL})"

if [ "$count" -gt 0 ]; then
  echo "check-stranded-signups: ${count} person(s) started signup and never got in." >&2
  echo "Re-run with --emails to write the addresses to .private/reports/ and follow up." >&2
  exit 1
fi

exit 0
