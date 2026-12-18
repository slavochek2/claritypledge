#!/usr/bin/env bash
# scripts/selfhosted/health.sh — health of the self-hosted TEST server (P1557, P1584)
#
#   health.sh [--source ssh|guest-attributes|none]
#
# Read-only. One line per check: "<check>: ok|warn|unknown: <detail>". A check that could not run
# is "unknown", never "ok". Exit 0 all ok, 1 any warn, 2 any unknown (and no warn).
# Output contract (shell-safety.md): no redirect or pipe tokens in status lines.
#
# Reachability and certificate are public HTTPS and always run. Disk and WAL come from --source:
#   ssh               (default) IAP SSH into the VM; needs a gcloud login with SSH rights (the Mac).
#   guest-attributes  the VM's own report (scripts/selfhosted/vm/cp-health-report.sh, every 10 min),
#                     read with compute.instances.getGuestAttributes only. Used by the scheduled
#                     workflow (.github/workflows/selfhosted-health.yml), whose account cannot SSH.
#                     Adds a services check: compose services stopped, restarting or unhealthy, and the call readings
#                     (P1882): calls-engine, calls-counters, calls-sweep.
#   none              skip disk and WAL.
# Our LiveKit server (test calls, P1882) is checked like the front door: it answers, and its certificate's days left.
# SELFHOSTED_HOST overrides the public host, and with it the LiveKit host, for the workflow's failure drill only.
set -uo pipefail

GCP_PROJECT="gen-lang-client-0869694595"; VM="cp-test-supabase"; ZONE="asia-southeast1-a"
HOST="${SELFHOSTED_HOST:-136-85-1-126.sslip.io}"
DISK_WARN_PCT=80; WAL_WARN_MB=2048; CERT_WARN_DAYS=14
COUNTER_WARN_PCT=80; SWEEP_WARN_S=1200   # the database refuses calls once the last good sweep is 20 min old (idle_stale)
REPORT_MAX_AGE_S=1800   # the reporter runs every 10 min; three missed runs is a broken reporter

SOURCE=ssh
while [ $# -gt 0 ]; do
  case "$1" in
    --source) [ $# -ge 2 ] || { echo "--source needs a value" >&2; exit 2; }; SOURCE="$2"; shift 2 ;;
    *) echo "usage: health.sh [--source ssh|guest-attributes|none]" >&2; exit 2 ;;
  esac
done
case "$SOURCE" in ssh|guest-attributes|none) ;; *) echo "unknown --source: $SOURCE" >&2; exit 2 ;; esac
# A host override reaches curl and openssl; refuse anything that is not a plain hostname.
case "$HOST" in ""|*[!a-z0-9.-]*|-*) echo "refusing SELFHOSTED_HOST: not a plain hostname" >&2; exit 2 ;; esac

LK_HOST="livekit.$HOST"

WARN=0; UNKNOWN=0
report() { echo "$1: $2: $3"; [ "$2" = warn ] && WARN=1; [ "$2" = unknown ] && UNKNOWN=1; return 0; }

# 1. The front door answers over HTTPS. Any HTTP answer counts and 000 is none. Kong answers 401 to a
# keyless request before it reaches the auth service, so this proves the proxy and gateway only; the
# services behind them are the services check (guest-attributes source).
code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$HOST/auth/v1/health")"; rc=$?
case "$code" in [1-9][0-9][0-9]|000) ;; *) code="" ;; esac
if [ -z "$code" ]; then report reachable unknown "curl could not run (exit $rc)"; else
case "$code" in 000) report reachable warn "no answer from https://$HOST" ;; 5*) report reachable warn "HTTP $code" ;; *) report reachable ok "front door HTTP $code" ;; esac
fi

# 2. Certificate days left. BSD date on the Mac, GNU date on the workflow runner.
# perl's alarm is the deadline on both the Mac and the runner (macOS has no timeout(1)): a host that
# accepts TCP and stalls TLS must not hold the run past the point where it can still alert.
cert_check() { # check-name host
  local end end_ts days
  end="$(echo | perl -e 'alarm shift; exec @ARGV' 15 openssl s_client -servername "$2" -connect "$2:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
  [ -n "$end" ] || { report "$1" unknown "could not read the certificate"; return; }
  end_ts="$(date -j -f '%b %e %T %Y %Z' "$end" +%s 2>/dev/null || date -d "$end" +%s 2>/dev/null || true)"
  [ -n "$end_ts" ] || { report "$1" unknown "could not parse the expiry date"; return; }
  days=$(( (end_ts - $(date +%s)) / 86400 ))
  if [ "$days" -lt "$CERT_WARN_DAYS" ]; then report "$1" warn "$days days left"; else report "$1" ok "$days days left"; fi
}
cert_check cert "$HOST"

# 2a. Our LiveKit server, through the same Caddy. Its root answers 200 itself; a 502 is Caddy with no server behind it.
code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$LK_HOST/")"; rc=$?
case "$code" in
  200) report calls-server ok "LiveKit answers" ;;
  000) report calls-server warn "no answer from https://$LK_HOST" ;;
  [1-9][0-9][0-9]) report calls-server warn "https://$LK_HOST answered HTTP $code, not LiveKit's 200" ;;
  *) report calls-server unknown "curl could not run (exit $rc)" ;;
esac
cert_check calls-cert "$LK_HOST"

# 2b. Sign-in links go back to the worktree port they came from (P1705). Public HTTPS like 1 and 2, so
# it runs from every source. auth-redirects.sh prints one line in this script's own format; its
# verdict is re-read through report() so a warn or unknown sets the exit code here too.
ar_line="$("$(dirname "$0")/auth-redirects.sh" --check --quiet 2>&1 | tail -n 1)"
case "$ar_line" in
  "auth-redirects: ok: "*) report auth-redirects ok "${ar_line#auth-redirects: ok: }" ;;
  "auth-redirects: warn: "*) report auth-redirects warn "${ar_line#auth-redirects: warn: }" ;;
  "auth-redirects: unknown: "*) report auth-redirects unknown "${ar_line#auth-redirects: unknown: }" ;;
  *) report auth-redirects unknown "auth-redirects.sh gave no verdict" ;;
esac

# 3-4. Disk and WAL.
[ "$SOURCE" = none ] && { [ "$WARN" = 1 ] && exit 1; [ "$UNKNOWN" = 1 ] && exit 2; exit 0; }
command -v gcloud >/dev/null 2>&1 || PATH="/opt/homebrew/share/google-cloud-sdk/bin:$PATH"
pct=""; wal=""; down=""; why=""; lk_host=""; lk_min=""; lk_mb=""; lk_sweep=""
if ! command -v gcloud >/dev/null 2>&1 || ! gcloud auth print-access-token >/dev/null 2>&1; then
  why="gcloud not logged in"
elif [ "$SOURCE" = ssh ]; then
  out="$(gcloud compute ssh "$VM" --project="$GCP_PROJECT" --zone="$ZONE" --tunnel-through-iap --quiet --command \
    "echo DISK:\$(df --output=pcent / | tail -1 | tr -dc 0-9); echo WAL:\$(sudo docker exec supabase-db psql -U postgres -At -c 'select (coalesce(sum(size),0)/1048576)::bigint from pg_ls_waldir()'); printf 'ALLOW:%s\\n' \"\$(sudo docker exec supabase-auth printenv GOTRUE_URI_ALLOW_LIST)\"" 2>/dev/null)"; ssh_rc=$?
  # A failed session proves nothing, whatever it printed before failing.
  [ "$ssh_rc" -eq 0 ] || { out=""; why="ssh failed"; }
  # Tagged lines, so a banner or warning on stdout can never be read as a number.
  pct="$(printf '%s\n' "$out" | sed -n 's/^DISK:\([0-9][0-9]*\)$/\1/p')"; wal="$(printf '%s\n' "$out" | sed -n 's/^WAL:\([0-9][0-9]*\)$/\1/p')"
  # P1705: the auth allow list the running container uses, judged entry by entry. The probe in 2b
  # samples behaviour; this reads what an edit could add that no probe happens to try.
  # The allow list is printed last, and a line break inside it must reach the audit, so every line
  # from ALLOW: on is kept (auth-redirects.sh --classify refuses an entry holding one).
  allow="$(printf '%s\n' "$out" | sed -n '/^ALLOW:/,$p' | sed '1s/^ALLOW://')"
else
  # JSON, not CSV: gcloud quotes a CSV value that contains a comma ("auth,storage"), which would turn
  # two down services into "no reading". jq flattens it to key,value lines.
  out="$(gcloud compute instances get-guest-attributes "$VM" --project="$GCP_PROJECT" --zone="$ZONE" \
    --query-path=cp-health/ --format=json 2>/dev/null | jq -r '.[] | "\(.key),\(.value)"' 2>/dev/null)"; ga_rc=$?
  [ "$ga_rc" -eq 0 ] || { out=""; why="could not read guest attributes"; }
  attr() { sed -n "/^$1,[0-9][0-9]*$/{s/^$1,//p;q;}" <<< "$out"; }
  ts="$(attr ts)"
  if [ -n "$out" ] && [ -z "$ts" ]; then why="the VM report has no timestamp"
  elif [ -n "$ts" ]; then
    age=$(( $(date +%s) - ts ))
    # A ts in the future would read as fresh forever; allow only small clock skew.
    if [ "$age" -lt -300 ]; then why="the VM report is dated in the future"
    elif [ "$age" -gt "$REPORT_MAX_AGE_S" ]; then why="the VM last reported $(( age / 60 )) min ago"
    else pct="$(attr disk)"; wal="$(attr wal)"
      down="$(sed -n '/^down,[a-z0-9_,-]*$/{s/^down,//p;q;}' <<< "$out")"
      lk_host="$(sed -n '/^lk-host,[a-z0-9-][a-z0-9-]*\.[a-z0-9.-]*$/{s/^lk-host,//p;q;}' <<< "$out")"
      lk_min="$(attr lk-minutes)"; lk_mb="$(attr lk-mb)"; lk_sweep="$(attr lk-sweep)"; fi
  fi
fi
if [ -z "$pct" ]; then report disk unknown "${why:-no disk reading}"
elif [ "$pct" -ge "$DISK_WARN_PCT" ]; then report disk warn "${pct}% used"; else report disk ok "${pct}% used"; fi
if [ -z "$wal" ]; then report wal unknown "${why:-could not read WAL size}"
elif [ "$wal" -ge "$WAL_WARN_MB" ]; then report wal warn "${wal} MB"; else report wal ok "${wal} MB"; fi
if [ "$SOURCE" = ssh ]; then
  if [ -n "$why" ]; then report auth-config unknown "$why"
  else
    ac_line="$(printf '%s' "${allow:-}" | "$(dirname "$0")/auth-redirects.sh" --classify 2>&1 | tail -n 1)"
    case "$ac_line" in
      "auth-config: ok: "*) report auth-config ok "${ac_line#auth-config: ok: }" ;;
      "auth-config: warn: "*) report auth-config warn "${ac_line#auth-config: warn: }" ;;
      "auth-config: unknown: "*) report auth-config unknown "${ac_line#auth-config: unknown: }" ;;
      *) report auth-config unknown "auth-redirects.sh gave no verdict" ;;
    esac
  fi
fi
if [ "$SOURCE" = guest-attributes ]; then
  if [ -z "$down" ]; then report services unknown "${why:-no service reading}"
  elif [ "$down" = none ]; then report services ok "every stack container running and healthy"
  else report services warn "not running or unhealthy: ${down//,/, }"; fi
  # P1882: TEST's calls. A reading the VM could not take is unknown, never ok.
  case "$lk_host" in
    "") report calls-engine unknown "${why:-no reading of the engine TEST uses}" ;;
    "$LK_HOST") report calls-engine ok "TEST calls use our own server" ;;
    *.livekit.cloud) report calls-engine warn "TEST calls use LiveKit Cloud and spend real users' minutes; go back with scripts/selfhosted/livekit-switch.mjs self" ;;
    *) report calls-engine warn "TEST calls use neither our server nor LiveKit Cloud; scripts/selfhosted/livekit.sh status reads it again" ;;
  esac
  if [ -z "$lk_min" ] || [ -z "$lk_mb" ]; then report calls-counters unknown "${why:-no reading of the call counters}"
  elif [ "$lk_min" -ge "$COUNTER_WARN_PCT" ] || [ "$lk_mb" -ge "$COUNTER_WARN_PCT" ]; then
    report calls-counters warn "TEST's own monthly stop is near (minutes ${lk_min}%, data ${lk_mb}%) and would block test calls; reset it with scripts/selfhosted/livekit.sh reset-counter"
  else report calls-counters ok "minutes ${lk_min}%, data ${lk_mb}% of TEST's monthly stop"; fi
  if [ -z "$lk_sweep" ]; then report calls-sweep unknown "${why:-no reading of the call sweep}"
  elif [ "$lk_sweep" -gt "$SWEEP_WARN_S" ]; then report calls-sweep warn "the last good call sweep was $(( lk_sweep / 60 )) min ago, so TEST refuses calls"
  else report calls-sweep ok "last good sweep $(( lk_sweep / 60 )) min before the report"; fi
fi

[ "$WARN" = 1 ] && exit 1
[ "$UNKNOWN" = 1 ] && exit 2
exit 0
