#!/usr/bin/env bash
# scripts/selfhosted/upkeep.sh — weekly drift report for the self-hosted TEST server (P1584, /weekly)
#
#   upkeep.sh [--no-prod]
#
# Read-only, report only: it never upgrades, reboots or re-syncs anything. An agent reads the report
# and proposes the action; a human approves it (P1584 Non-Goals). One line per check:
#   images     running image tags against the pinned stack (docker-compose.yml + override on the VM)
#   upstream   the pinned stack release against upstream supabase/docker versions.md
#   livekit    the pinned LiveKit server (test calls, P1882) against LiveKit's latest stable release
#   os         pending OS updates, security ones counted separately; unattended-upgrades enabled;
#              package lists fresh (stale lists make "0 pending" meaningless)
#   reboot     /var/run/reboot-required (unattended upgrades install security fixes but never reboot)
#   templates  the auth service fetches the served templates, and they match prod's (one Keychain
#              dialog: the prod Management API token). --no-prod skips it and reports unknown.
#   hosted     hosted TEST is paused, its default state (P1606); warns when it is switched on
# Format "<check>: ok|warn|unknown: <detail>". Exit 0 all ok, 1 any warn, 2 any unknown (and no warn).
# Output contract (shell-safety.md): no redirect or pipe tokens in status lines.
set -uo pipefail

# P1672: this is MAIN-LANE maintenance (the shared stack's images, OS and templates). Its target is explicit
# here and deliberately NOT resolver-driven: a worktree that holds a lane must not redirect it.
GCP_PROJECT="gen-lang-client-0869694595"; VM="cp-test-supabase"; ZONE="asia-southeast1-a"
HOST="136-85-1-126.sslip.io"; PROD_REF="besjtuodziykmjidubzw"
UPSTREAM_VERSIONS="${UPSTREAM_VERSIONS_URL:-https://raw.githubusercontent.com/supabase/supabase/master/docker/versions.md}"
LIVEKIT_LATEST="https://api.github.com/repos/livekit/livekit/releases/latest"   # GitHub leaves prereleases and drafts out
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; ENV_FILE="${UPKEEP_ENV_FILE:-$ROOT/.env.local}"
NO_PROD=0; [ "${1:-}" = "--no-prod" ] && NO_PROD=1

WARN=0; UNKNOWN=0
report() { echo "$1: $2: $3"; [ "$2" = warn ] && WARN=1; [ "$2" = unknown ] && UNKNOWN=1; return 0; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT; chmod 700 "$TMP"
tag() { printf '%s\n' "$OUT" | sed -n "s/^$1://p"; }

# --- One IAP SSH session; every value comes back on a tagged line ---------------------------------
command -v gcloud >/dev/null 2>&1 || PATH="/opt/homebrew/share/google-cloud-sdk/bin:$PATH"
OUT=""
if command -v gcloud >/dev/null 2>&1 && gcloud auth print-access-token >/dev/null 2>&1; then
  # set -e + pipefail on the VM: a docker or jq failure ends the session before END:ok, so it can
  # never be read as "zero services, all fine".
  OUT="$(gcloud compute ssh "$VM" --project="$GCP_PROJECT" --zone="$ZONE" --tunnel-through-iap --quiet --command '
    set -eo pipefail
    cd /opt/supabase/docker
    sudo docker compose config --format json | jq -r ".services|to_entries[]|\"PIN:\(.key) \(.value.image)\""
    sudo docker compose ps --status running --format "{{.Service}} {{.Image}}" | sed "s/^/RUN:/"
    echo "RELEASE:$(grep -m1 -E "^## [0-9]{4}-[0-9]{2}-[0-9]{2}" versions.md | cut -c4-)"
    echo "APT:$(/usr/lib/update-notifier/apt-check 2>&1)"
    echo "UU:$(systemctl is-enabled unattended-upgrades 2>&1 || true)"
    echo "APTAGE:$(( ( $(date +%s) - $(stat -c %Y /var/lib/apt/periodic/update-success-stamp 2>/dev/null || echo 0) ) / 86400 ))"
    # From the RUNNING auth container, not the compose files: an edited file the container was never
    # recreated from would otherwise pass while GoTrue still fetches something else.
    # A removed auth container must not end the session: the images line reports it, and an empty URL
    # pair makes the templates line warn.
    E="$(sudo docker inspect supabase-auth --format "{{range .Config.Env}}{{println .}}{{end}}" 2>/dev/null || true)"
    echo "TPLURL:$(sed -n "s/^GOTRUE_MAILER_TEMPLATES_MAGIC_LINK=//p" <<< "$E") $(sed -n "s/^GOTRUE_MAILER_TEMPLATES_CONFIRMATION=//p" <<< "$E")"
    if [ -f /var/run/reboot-required ]; then echo "REBOOT:yes $(tr "\n" " " < /var/run/reboot-required.pkgs 2>/dev/null)"; else echo "REBOOT:no"; fi
    echo "END:ok"' 2>/dev/null)" || OUT=""
fi
# A session that did not reach its last line proves nothing about the lines before it.
[ "$(tag END)" = ok ] || OUT=""

# --- images ---------------------------------------------------------------------------------------
release="$(tag RELEASE)"
if [ -z "$OUT" ]; then report images unknown "ssh to the VM failed or gcloud is not logged in"
else
  # Per service, so a service switched to another service's pinned image is still caught.
  tag PIN > "$TMP/pin"; tag RUN > "$TMP/run"
  n_svc="$(wc -l < "$TMP/pin" | tr -d ' ')"
  # FILENAME, not NR==FNR: with nothing running, the run list is empty and NR==FNR would read the pin
  # list as the first file, reporting a fully stopped stack as healthy.
  off="$(awk -v P="$TMP/pin" 'FILENAME==P{pin[$1]=$2; next} pin[$1]!=$2{printf "%s=%s ", $1, $2}' "$TMP/pin" "$TMP/run")"
  down="$(awk -v R="$TMP/run" 'FILENAME==R{up[$1]=1; next} !($1 in up){printf "%s ", $1}' "$TMP/run" "$TMP/pin")"
  floating="$(awk '$2 !~ /:[^:]*[0-9]+\.[0-9]+/{printf "%s ", $2}' "$TMP/pin")"
  if [ "$n_svc" = 0 ]; then report images unknown "the VM listed no pinned services"
  elif [ -n "$off" ]; then report images warn "running a different image than pinned: ${off% }"
  elif [ -n "$down" ]; then report images warn "not running: ${down% }"
  else report images ok "$n_svc services on the pinned images (release ${release:-unknown})${floating:+; floating tag: ${floating% }}"; fi
fi

# --- upstream -------------------------------------------------------------------------------------
if curl -sf -m 15 "$UPSTREAM_VERSIONS" -o "$TMP/upstream.md"; then
  latest="$(grep -m1 -E '^## [0-9]{4}-[0-9]{2}-[0-9]{2}' "$TMP/upstream.md" | cut -c4-)"
  if [ -z "$latest" ] || [ -z "$release" ]; then report upstream unknown "could not read a release date (pinned ${release:-?}, upstream ${latest:-?})"
  elif [[ "$latest" > "$release" ]]; then
    # Image lines in every upstream section newer than the pin.
    n="$(awk -v pin="## $release" '/^## [0-9]/{if($0==pin)exit; s=1} s&&/^- /' "$TMP/upstream.md" | wc -l | tr -d ' ')"
    report upstream warn "pinned $release, upstream $latest: $n image changes since; upgrade on a disposable clone first (recipe)"
  else report upstream ok "pinned $release is upstream's latest"; fi
else report upstream unknown "could not fetch upstream versions.md"; fi

# --- livekit ---------------------------------------------------------------------------------------
lk_pin="$(tag PIN | sed -n -E 's#^livekit livekit/livekit-server:v([0-9]+\.[0-9]+\.[0-9]+)(@.*)?$#\1#p')"
lk_new=""
if curl -sf -m 15 "$LIVEKIT_LATEST" -o "$TMP/livekit.json"; then
  lk_new="$(python3 -I -c 'import json,re,sys; m=re.fullmatch(r"v(\d+\.\d+\.\d+)", json.load(open(sys.argv[1])).get("tag_name","")); print(m.group(1) if m else "")' "$TMP/livekit.json" 2>/dev/null)"
fi
if [ -z "$OUT" ] || [ -z "$(tag PIN)" ]; then report livekit unknown "no VM reading"
elif [ -z "$lk_pin" ]; then report livekit warn "the stack pins no exact LiveKit version"
elif [ -z "$lk_new" ]; then report livekit unknown "could not read LiveKit's latest release (pinned $lk_pin)"
elif [ "$lk_pin" = "$lk_new" ]; then report livekit ok "pinned $lk_pin is the latest stable release"
elif [ "$(printf '%s\n' "$lk_pin" "$lk_new" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)" = "$lk_pin" ]; then report livekit ok "pinned $lk_pin is newer than the latest listed, $lk_new"
else report livekit warn "pinned $lk_pin, latest stable $lk_new: read its release notes for security fixes; steps are in the private server recipe"; fi

# --- os, reboot -----------------------------------------------------------------------------------
apt="$(tag APT)"; uu="$(tag UU)"; reboot="$(tag REBOOT)"; apt_age="$(tag APTAGE)"
if [ -z "$OUT" ]; then report os unknown "no VM reading"; report reboot unknown "no VM reading"
else
  all="${apt%%;*}"; sec="${apt#*;}"
  case "$all:$sec:$apt_age" in
    *[!0-9:]*|:*|*::*|*:) report os unknown "apt-check gave no count" ;;
    *)
      # A count is only as fresh as the package lists: with the periodic update off, lists go stale
      # and 0 pending is meaningless.
      if [ "$apt_age" -gt 3 ]; then report os warn "package lists are $apt_age days old, so the pending count (${sec} security) is stale"
      elif [ "$uu" != enabled ]; then report os warn "unattended-upgrades is $uu; $sec security of $all pending"
      elif [ "$sec" -gt 0 ]; then report os warn "$sec security updates pending of $all (unattended-upgrades enabled but behind)"
      else report os ok "0 security updates pending ($all other, lists $apt_age days old); unattended-upgrades enabled"; fi ;;
  esac
  case "$reboot" in no) report reboot ok "no reboot pending" ;; yes*) report reboot warn "reboot pending for: ${reboot#yes }" ;; *) report reboot unknown "no reading" ;; esac
fi

# --- templates ------------------------------------------------------------------------------------
if [ "$NO_PROD" = 1 ]; then report templates unknown "skipped (--no-prod)"
else
  mkdir -p "$TMP/vm"; fetched=1
  for f in magic_link.html confirmation.html; do
    curl -sf -m 15 "https://$HOST/_cp-email-templates/$f" -o "$TMP/vm/$f" || fetched=0
  done
  want="https://$HOST/_cp-email-templates/magic_link.html https://$HOST/_cp-email-templates/confirmation.html"
  if [ -z "$OUT" ]; then report templates unknown "no VM reading of the auth service's template URLs"
  elif [ "$(tag TPLURL)" != "$want" ]; then
    # Comparing the served files proves nothing if GoTrue is configured to fetch something else.
    report templates warn "the auth service does not fetch the served templates (got: $(tag TPLURL))"
  elif [ "$fetched" = 0 ]; then report templates unknown "could not fetch the VM's templates"
  elif ! { source "$ROOT/scripts/keyring.sh" && KEYRING_REASON="weekly: compare TEST e-mail templates with prod (read-only)" keyring_require PROD_AUTH_CONFIG_READ_TOKEN; }; then
    report templates unknown "prod token not unlocked"
  else
    code="$(curl -s -m 20 -o "$TMP/prod.json" -w '%{http_code}' "https://api.supabase.com/v1/projects/$PROD_REF/config/auth" \
      -H @<(printf 'Authorization: Bearer %s\n' "$PROD_AUTH_CONFIG_READ_TOKEN"))"
    unset PROD_AUTH_CONFIG_READ_TOKEN
    if [ "$code" != 200 ]; then
      # The API's own message (a missing permission, a revoked token) is what tells you the fix; it
      # never contains the token. Cut short and stripped of shell-unsafe characters (shell-safety.md).
      msg="$(python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d.get("message",""))' "$TMP/prod.json" 2>/dev/null | tr '\r\n' '  ' | tr -d '<>|' | cut -c1-120)"
      report templates unknown "prod config read failed (HTTP $code${msg:+: $msg})"
    else
      # The script prints its own "templates:" line; its exit code carries the verdict.
      t_rc=0; t_out="$(python3 -I "$ROOT/scripts/selfhosted/lib/email_template_drift.py" "$TMP/prod.json" "$TMP/vm" 2>&1)" || t_rc=$?
      case "$t_rc:$t_out" in
        0:templates:\ ok:*) echo "$t_out" ;;
        1:templates:\ warn:*) echo "$t_out"; WARN=1 ;;
        2:templates:\ unknown:*) echo "$t_out"; UNKNOWN=1 ;;
        *) report templates unknown "the comparison crashed (exit $t_rc)" ;;
      esac
    fi
  fi
fi

# --- hosted fallback ------------------------------------------------------------------------------
# P1606: hosted TEST is paused by default, so paused is ok and answering is the thing to report.
# The routine-half test token in .env.local; .env.local still names hosted TEST (P1557).
envval() { grep "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '\r' | sed -E "s/^[\"']//; s/[\"']$//"; }
ref="$(envval VITE_SUPABASE_URL | sed 's|https://||' | cut -d. -f1)"
tok="$(envval SUPABASE_TEST_WRITE_TOKEN)"
if [ -z "$ref" ] || [ -z "$tok" ]; then report hosted unknown "no hosted TEST ref or token in .env.local"
elif [ "$ref" = "$PROD_REF" ]; then report hosted unknown ".env.local names the prod project; refusing"
else
  # The token is scoped to database queries (it cannot read project status), and that is the path
  # the hosted leg of migrate.sh takes, so probe exactly that: a read-only select 1.
  code="$(curl -s -m 20 -o "$TMP/hosted.json" -w '%{http_code}' -X POST "https://api.supabase.com/v1/projects/$ref/database/query" \
    -H @<(printf 'Authorization: Bearer %s\n' "$tok") -H 'Content-Type: application/json' \
    --data '{"query":"select 1 as ok","read_only":true}')"
  if [ "$code" = 201 ] && grep -q '"ok":1' "$TMP/hosted.json"; then
    report hosted warn "hosted TEST is switched on; pause it in the dashboard once the founder's use has ended"
  elif [ "$code" = 000 ]; then report hosted unknown "no answer from the Management API"
  elif grep -qiE 'paus|inactive|restor|not accessible' "$TMP/hosted.json"; then report hosted ok "hosted TEST is paused (the default, P1606)"
  else report hosted warn "hosted TEST did not answer and does not read as paused (HTTP $code)"; fi
fi
unset tok

[ "$WARN" = 1 ] && exit 1
[ "$UNKNOWN" = 1 ] && exit 2
exit 0
