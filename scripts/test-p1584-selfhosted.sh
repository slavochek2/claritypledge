#!/usr/bin/env bash
# Hermetic tests for P1584: health.sh guest-attribute source, day-health.sh verdicts, upkeep.sh
# parsing, email_template_drift.py. Fake gcloud/gh/curl/openssl on PATH; nothing reaches the network.
# Each case pairs a known-good input with known-bad ones, so a check that always passes fails here.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; SH="$ROOT/scripts/selfhosted"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"; PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); echo "PASS: $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL: $1"; echo "$2" | sed 's/^/    /'; }
# expect <name> <want-exit> <want-grep> -- cmd...
expect() {
  local name="$1" want="$2" pat="$3"; shift 4
  local out rc; out="$("$@" 2>&1)"; rc=$?
  if [ "$rc" = "$want" ] && grep -qE "$pat" <<< "$out"; then ok "$name"; else bad "$name (exit $rc, want $want, /$pat/)" "$out"; fi
}

# --- fakes: behaviour comes from files in $T --------------------------------------------------------
cat > "$T/bin/curl" <<EOF
#!/usr/bin/env bash
# P1705: health.sh also runs auth-redirects.sh, whose probes are GET /auth/v1/verify with a
# redirect_to. Play GoTrue with the safe allow list: a four-digit localhost port is honoured,
# anything else falls back to SITE_URL. \$T/auth-open honours everything; \$T/auth-glob plays the old
# localhost:* entry, whose * matches any run without a dot or slash (the userinfo bypass).
case "\$*" in *"/auth/v1/verify"*)
  rt=""; prev=""; for a in "\$@"; do [ "\$prev" = --data-urlencode ] && case "\$a" in redirect_to=*) rt="\${a#redirect_to=}" ;; esac; prev="\$a"; done
  ok=0; printf '%s' "\$rt" | grep -Eq '^http://localhost:[0-9]{4}(/.*)?\$' && ok=1
  [ -f "$T/auth-open" ] && ok=1
  [ -f "$T/auth-glob" ] && printf '%s' "\$rt" | grep -Eq '^http://localhost:[^./]+(/.*)?\$' && ok=1
  if [ "\$ok" = 1 ]; then printf '%s' "\$rt"; else printf 'https://136-85-1-126.sslip.io/'; fi
  exit 0 ;;
esac
# -o FILE writes the body; -w prints the code. Bodies come from \$T/curl-<pattern>.
out=""; url=""; while [ \$# -gt 0 ]; do case "\$1" in -o) out="\$2"; shift 2 ;; -w|-m|-H|-X|--data) shift 2 ;; -*) shift ;; *) url="\$1"; shift ;; esac; done
case "\$url" in
  */auth/v1/health) printf 401; exit 0 ;;
  # P1882: our LiveKit server's root, its code from \$T/lk-code (default 200), and LiveKit's release list.
  https://livekit.*) cat "$T/lk-code" 2>/dev/null || printf 200; exit 0 ;;
  *repos/livekit/livekit/releases/latest) f="$T/curl-livekit" ;;
  *versions.md) f="$T/curl-upstream" ;;
  */database/query) f="$T/curl-hosted" ;;
  *) exit 22 ;;
esac
[ -f "\$f" ] || exit 22
code="\$(head -1 "\$f")"; body="\$(tail -n +2 "\$f")"
if [ -n "\$out" ]; then printf '%s' "\$body" > "\$out"; else printf '%s' "\$body"; fi
case "\$url" in */database/query) printf '%s' "\$code" ;; esac
exit 0
EOF
cat > "$T/bin/openssl" <<'EOF'
#!/usr/bin/env bash
case "$1" in x509) echo "notAfter=Jan 25 12:00:00 2099 GMT" ;; esac
exit 0
EOF
cat > "$T/bin/gcloud" <<EOF
#!/usr/bin/env bash
case "\$*" in
  "auth print-access-token") echo tok ;;
  *get-guest-attributes*) [ -f "$T/ga" ] || exit 1
    # The real shape (--format=json): a list of {namespace,key,value}. Values with commas stay intact.
    python3 -I -c 'import json,sys; print(json.dumps([{"namespace":"cp-health","key":k,"value":v} for k,v in (l.rstrip("\n").split(",",1) for l in open(sys.argv[1]) if "," in l)]))' "$T/ga" ;;
  *"compute ssh"*) [ -f "$T/ssh" ] || exit 255; cat "$T/ssh" ;;
  *) exit 1 ;;
esac
EOF
cat > "$T/bin/gh" <<EOF
#!/usr/bin/env bash
case "\$1 \$2" in
  "run list") [ -f "$T/runs" ] || exit 1; cat "$T/runs" ;;
  "issue list") cat "$T/issues" 2>/dev/null || echo '[]' ;;
  "workflow view") case "\${GH_VIEW:-yes}" in yes) exit 0 ;; no) echo "HTTP 404: workflow x not found on the default branch" >&2; exit 1 ;; *) echo "error connecting" >&2; exit 1 ;; esac ;;
  *) exit 1 ;;
esac
EOF
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH"
now=$(date +%s)

# --- health.sh --source guest-attributes ------------------------------------------------------------
LK="$(printf 'lk-host,livekit.136-85-1-126.sslip.io\nlk-minutes,58\nlk-mb,10\nlk-sweep,290')"
ga() { printf 'disk,%s\nwal,%s\ndown,%s\n%s\nts,%s\n' "$1" "$2" "$3" "$LK" "$4" > "$T/ga"; }
# lk <key> <value>: the healthy report with one call reading changed (P1882).
lk() { ga 18 64 none "$now"; sed -i.bak "s/^$1,.*/$1,$2/" "$T/ga"; }
GA=(-- "$SH/health.sh" --source guest-attributes)
ga 18 64 none "$now"
expect "health: fresh VM report is ok" 0 '^services: ok: every stack container' "${GA[@]}"
expect "health: front door answer is labelled as such" 0 '^reachable: ok: front door HTTP 401' "${GA[@]}"
ga 91 64 none "$now"
expect "health: full disk warns" 1 '^disk: warn: 91% used' "${GA[@]}"
ga 18 64 auth,storage "$now"
expect "health: a down service warns, by name" 1 '^services: warn: not running or unhealthy: auth, storage' "${GA[@]}"
ga 18 64 none "$((now - 7200))"
expect "health: stale VM report is unknown, never ok" 2 '^disk: unknown: the VM last reported 120 min ago' "${GA[@]}"
ga 18 64 none "$((now + 86400 * 365))"
expect "health: a report dated in the future is unknown, never ok" 2 '^services: unknown: the VM report is dated in the future' "${GA[@]}"
printf 'disk,18\nwal,64\ndown,none\n' > "$T/ga"
expect "health: report without ts is unknown" 2 'no timestamp' "${GA[@]}"
printf 'disk,18\nwal,64\nts,%s\n' "$now" > "$T/ga"
expect "health: report without a service reading is unknown" 2 '^services: unknown: no service reading' "${GA[@]}"
ga 18 64 'x;rm' "$now"
expect "health: a malformed service list is unknown, never echoed" 2 '^services: unknown' "${GA[@]}"

# P1882: TEST's calls. Each reading fails on its own line, and a missing one is unknown, never ok.
ga 18 64 none "$now"
expect "calls: our own server in use is ok" 0 '^calls-engine: ok: ' "${GA[@]}"
expect "calls: counters and sweep in range are ok" 0 '^calls-counters: ok: minutes 58%, data 10%' "${GA[@]}"
lk lk-host proj-abc123.livekit.cloud
expect "calls: TEST pointed at LiveKit Cloud warns" 1 '^calls-engine: warn: TEST calls use LiveKit Cloud' "${GA[@]}"
lk lk-host livekit.136-85-1-126.sslip.io.example.com
expect "calls: a look-alike host warns" 1 '^calls-engine: warn: TEST calls use neither our server nor LiveKit Cloud' "${GA[@]}"
lk lk-host none
expect "calls: no engine reading is unknown" 2 '^calls-engine: unknown: no reading' "${GA[@]}"
lk lk-minutes 79
expect "calls: 79% of the minutes is still ok" 0 '^calls-counters: ok: minutes 79%' "${GA[@]}"
lk lk-minutes 80
expect "calls: 80% of the minutes warns with the reset command" 1 '^calls-counters: warn: .*minutes 80%.*livekit.sh reset-counter' "${GA[@]}"
lk lk-mb 93
expect "calls: 93% of the data limit warns too" 1 '^calls-counters: warn: .*data 93%' "${GA[@]}"
lk lk-mb none
expect "calls: half a counter reading is unknown, never ok" 2 '^calls-counters: unknown' "${GA[@]}"
lk lk-sweep 1500
expect "calls: a sweep 25 min old warns" 1 '^calls-sweep: warn: the last good call sweep was 25 min ago' "${GA[@]}"
lk lk-sweep none
expect "calls: no sweep reading is unknown" 2 '^calls-sweep: unknown' "${GA[@]}"
ga 18 64 livekit "$now"
expect "calls: the stopped LiveKit container is named" 1 '^services: warn: not running or unhealthy: livekit' "${GA[@]}"
printf 502 > "$T/lk-code"
expect "calls: Caddy answering for a dead LiveKit (502) warns" 1 '^calls-server: warn: .*HTTP 502' "${GA[@]}"
printf 000 > "$T/lk-code"
expect "calls: no answer from the address warns" 1 '^calls-server: warn: no answer' "${GA[@]}"
rm -f "$T/lk-code"
ga 18 64 none "$((now - 7200))"
expect "calls: a stale VM report makes the call readings unknown" 2 '^calls-engine: unknown: the VM last reported' "${GA[@]}"
rm -f "$T/ga"
expect "health: unreadable guest attributes are unknown" 2 '^wal: unknown: could not read guest attributes' "${GA[@]}"
expect "health: --source none skips disk and WAL" 0 '^cert: ok: ' -- "$SH/health.sh" --source none
expect "health: sign-in links go back to every worktree port" 0 '^auth-redirects: ok: ' -- "$SH/health.sh" --source none
touch "$T/auth-glob"
expect "health: the localhost:* glob (userinfo bypass) warns" 1 '^auth-redirects: warn: UNSAFE' -- "$SH/health.sh" --source none
rm -f "$T/auth-glob"; touch "$T/auth-open"
expect "health: an allow list that honours any host is unknown, never ok" 2 '^auth-redirects: unknown: control probe was not refused' -- "$SH/health.sh" --source none
rm -f "$T/auth-open"
expect "health: --source without a value refused, no hang" 2 'needs a value' -- "$SH/health.sh" --source
expect "health: bad --source refused" 2 'unknown --source' -- "$SH/health.sh" --source bogus
SELFHOSTED_HOST='a b' expect "health: non-hostname override refused" 2 'refusing SELFHOSTED_HOST' -- "$SH/health.sh" --source none

# --- day-health.sh ----------------------------------------------------------------------------------
iso() { python3 -I -c 'import sys,datetime as d; print(d.datetime.fromtimestamp(int(sys.argv[1]),d.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))' "$1"; }
run() { printf '[{"conclusion":"%s","createdAt":"%s","status":"completed","url":"https://x/runs/1"}]' "$1" "$(iso "$2")" > "$T/runs"; }
BOT='[{"number":7,"title":"Self-hosted TEST server health failing","author":{"login":"app/github-actions"}}]'
OTHER='[{"number":8,"title":"Self-hosted TEST server health failing","author":{"login":"someone"}}]'
export SELFHOSTED_WORKFLOW_ON_MAIN=yes
run success "$((now - 600))"; rm -f "$T/issues"
expect "day: fresh green run, no issue is ok" 0 '^workflow: ok: .*10 min ago' -- "$SH/day-health.sh"
echo "$BOT" > "$T/issues"
expect "day: bot's open alert issue warns" 1 'alert issue #7 is open' -- "$SH/day-health.sh"
echo "$OTHER" > "$T/issues"
expect "day: same title by another author is ignored" 0 '^workflow: ok' -- "$SH/day-health.sh"
rm -f "$T/issues"; run failure "$((now - 600))"
expect "day: a failed run warns (alerter broken)" 1 'last run itself failed' -- "$SH/day-health.sh"
run success "$((now - 50400 + 60))"
expect "day: a green run 13 h 59 min old is ok (GitHub's normal gap, P1736)" 0 '^workflow: ok: .*839 min ago' -- "$SH/day-health.sh"
run success "$((now - 50400 - 60))"
expect "day: a run just past 14 h is unknown" 2 'was 14 h ago' -- "$SH/day-health.sh"
echo '[]' > "$T/runs"
expect "day: on main with no scheduled run is unknown, no silent local probe" 2 '^workflow: unknown: .*no completed scheduled run' -- "$SH/day-health.sh"
rm -f "$T/runs"
expect "day: on main with gh failing is unknown, no silent local probe" 2 '^workflow: unknown: could not list' -- "$SH/day-health.sh"
SAFE_ALLOW='http://localhost:[0-9][0-9][0-9][0-9],http://localhost:[0-9][0-9][0-9][0-9]/**,https://136-85-1-126.sslip.io/**,http://localhost:6200/**'
printf 'DISK:18\nWAL:64\nALLOW:%s\n' "$SAFE_ALLOW" > "$T/ssh"
unset SELFHOSTED_WORKFLOW_ON_MAIN
GH_VIEW=no expect "day: GitHub says not on main: the local probe answers" 0 '^source: ok: local probe, because the workflow is not on main yet' -- "$SH/day-health.sh"
# P1705: the ssh source also reads the auth container's allow list and judges each entry.
expect "health ssh: an allow list that fixes every host is ok" 0 '^auth-config: ok: 4 entries' -- "$SH/health.sh" --source ssh
printf 'DISK:18\nWAL:64\nALLOW:%s,http://localhost:58??/**\n' "$SAFE_ALLOW" > "$T/ssh"
expect "health ssh: a glob before the path (58??) warns" 1 '^auth-config: warn: UNSAFE: 1 of 5 entries let the host vary: http://localhost:58\?\?/\*\*' -- "$SH/health.sh" --source ssh
printf 'DISK:18\nWAL:64\nALLOW:%s\n,http://*/**\n' "$SAFE_ALLOW" > "$T/ssh"
# The entry the break ends holds it too, so both are refused: 2 of 5.
expect "health ssh: an entry after a line break in the value is still judged" 1 '^auth-config: warn: UNSAFE: 2 of 5 entries let the host vary: .* http://\*/\*\* ' -- "$SH/health.sh" --source ssh
printf 'DISK:18\nWAL:64\n' > "$T/ssh"
expect "health ssh: no allow list read is unknown, never ok" 2 '^auth-config: unknown: the allow list could not be read' -- "$SH/health.sh" --source ssh
rm -f "$T/ssh"
expect "health ssh: a failed session is unknown for the allow list too" 2 '^auth-config: unknown: ssh failed' -- "$SH/health.sh" --source ssh
if "$SH/health.sh" --source none 2>&1 | grep -q '^auth-config:'; then bad "health --source none: no auth-config line (it needs ssh)" "an auth-config line was printed"; else ok "health --source none: no auth-config line (it needs ssh)"; fi
printf 'DISK:18\nWAL:64\nALLOW:%s\n' "$SAFE_ALLOW" > "$T/ssh"
GH_VIEW=error expect "day: GitHub unreachable: unknown, never a quiet local probe" 2 '^workflow: unknown: could not ask GitHub' -- "$SH/day-health.sh"

# --- the workflow's alert block, extracted verbatim from the YAML (P1567 pattern) -------------------
WF="$ROOT/.github/workflows/selfhosted-health.yml"
BLOCK="$T/alert-block.sh"
sed -n '/# BEGIN alert-block/,/# END alert-block/p' "$WF" | sed 's/^ *//' > "$BLOCK"
[ "$(grep -c 'BEGIN alert-block' "$BLOCK")" = 1 ] || { bad "alert block markers" "not found once in $WF"; }
cat > "$T/bin/gh" <<EOF
#!/usr/bin/env bash
echo "gh \$*" >> "$T/gh.log"
case "\$1 \$2" in
  "run list") [ -f "$T/runs" ] || exit 1; cat "$T/runs" ;;
  "issue list") [ "\${GH_LIST_FAIL:-0}" = 1 ] && exit 1; cat "$T/issues" 2>/dev/null || echo '[]' ;;
  "workflow view") case "\${GH_VIEW:-yes}" in yes) exit 0 ;; no) echo "HTTP 404: workflow x not found on the default branch" >&2; exit 1 ;; *) echo "error connecting" >&2; exit 1 ;; esac ;;
esac
exit 0
EOF
chmod +x "$T/bin/gh"
# alert <block> <HEALTH_CODE or UNSET> <issues json or none> [drill host] -> $T/gh.log
alert() {
  : > "$T/gh.log"; rm -f "$T/issues"; [ "$3" = none ] || echo "$3" > "$T/issues"
  echo "reachable: warn: no answer" > "$T/health-output.txt"
  ( cd "$T" && env ${2:+$( [ "$2" = UNSET ] || echo HEALTH_CODE="$2")} DRILL_HOST="${4:-}" \
      GITHUB_SERVER_URL=https://github.com GITHUB_REPOSITORY=o/r GITHUB_RUN_ID=42 \
      bash -c 'set -euo pipefail; . "$1"' _ "$1" ) > "$T/alert.out" 2>&1
}
want() { # want <name> <grep -E on the gh log> [absent-pattern]
  if grep -qE "$2" "$T/gh.log" && { [ -z "${3:-}" ] || ! grep -qE "$3" "$T/gh.log"; }; then ok "$1"; else bad "$1" "$(cat "$T/gh.log" "$T/alert.out")"; fi
}
alert "$BLOCK" 1 none;            want "alert: problem, no issue: creates" '^gh issue create --title Self-hosted TEST server health failing --body-file'
alert "$BLOCK" 2 "$BOT";          want "alert: unknown, issue open: comments on #7" '^gh issue comment 7 ' 'issue create'
alert "$BLOCK" 0 "$BOT";          want "alert: healthy, issue open: closes #7" '^gh issue close 7 '
alert "$BLOCK" UNSET none;        want "alert: setup failed (no code): creates, says did not run" '^gh issue create' ; grep -q 'did not run' "$T/issue-body.md" && ok "alert: body says did not run" || bad "alert: body says did not run" "$(cat "$T/issue-body.md")"
alert "$BLOCK" 1 "$OTHER";        want "alert: a same-title issue by another author is not reused" '^gh issue create' 'issue comment 8'
GH_LIST_FAIL=1 alert "$BLOCK" 1 none; want "alert: a failed lookup still creates" '^gh issue create'
alert "$BLOCK" 1 none nope.invalid; want "alert: drill opens its own (drill) issue" 'issue create --title Self-hosted TEST server health failing \(drill\)'
alert "$BLOCK" 0 "$BOT" nope.invalid; want "alert: a healthy drill never closes the real issue" '^gh issue list' 'issue close'
# Control: the same block with the create call removed must fail the create case.
sed 's/gh issue create --title "\$TITLE" --body-file issue-body.md/true/' "$BLOCK" > "$T/mutant.sh"
alert "$T/mutant.sh" 1 none
if grep -q '^gh issue create' "$T/gh.log"; then bad "alert control: mutant without create is caught" "$(cat "$T/gh.log")"; else ok "alert control: mutant without create is caught"; fi

# --- upkeep.sh --no-prod ----------------------------------------------------------------------------
printf 'VITE_SUPABASE_URL=https://hostedref.supabase.co\nSUPABASE_TEST_WRITE_TOKEN=sbp_fake\n' > "$T/env"
export UPKEEP_ENV_FILE="$T/env"
printf '200\n## 2026-08-03\n- a:1.0\n' > "$T/curl-upstream"
printf '200\n{"tag_name":"v1.14.1"}' > "$T/curl-livekit"
printf '400\n{"message":"Database is possibly not accessible at the moment"}' > "$T/curl-hosted"  # P1606: paused is the default
good_ssh() {
  cat <<'EOF'
PIN:auth supabase/gotrue:v2.189.0
PIN:db supabase/postgres:17.6.1.136
PIN:caddy caddy:2
PIN:livekit livekit/livekit-server:v1.14.1@sha256:d5156d09b1053fd51a11d4cb568031185813044ea6a93a19363705fa270b1b3c
RUN:auth supabase/gotrue:v2.189.0
RUN:db supabase/postgres:17.6.1.136
RUN:caddy caddy:2
RUN:livekit livekit/livekit-server:v1.14.1@sha256:d5156d09b1053fd51a11d4cb568031185813044ea6a93a19363705fa270b1b3c
RELEASE:2026-08-03
APT:1;0
UU:enabled
APTAGE:0
TPLURL:https://136-85-1-126.sslip.io/_cp-email-templates/magic_link.html https://136-85-1-126.sslip.io/_cp-email-templates/confirmation.html
REBOOT:no
END:ok
EOF
}
good_ssh > "$T/ssh"
expect "upkeep: all good except the skipped template check" 2 '^images: ok: 4 services on the pinned images \(release 2026-08-03\); floating tag: caddy:2' -- "$SH/upkeep.sh" --no-prod
expect "upkeep: paused hosted TEST is ok" 2 '^hosted: ok: hosted TEST is paused' -- "$SH/upkeep.sh" --no-prod
expect "upkeep: LiveKit on its latest release is ok" 2 '^livekit: ok: pinned 1.14.1 is the latest' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's/:v1.14.1@/:v1.14.0@/' > "$T/ssh"
expect "upkeep: LiveKit pinned one release back warns and names the update" 1 '^livekit: warn: pinned 1.14.0, latest stable 1.14.1' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's/:v1.14.1@/:v1.9.12@/' > "$T/ssh"
expect "upkeep: 1.9.12 is older than 1.14.1 (numbers, not text)" 1 '^livekit: warn: pinned 1.9.12' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's#livekit-server:v1.14.1@.*#livekit-server:latest#' > "$T/ssh"
expect "upkeep: LiveKit on a floating tag warns" 1 '^livekit: warn: the stack pins no exact' -- "$SH/upkeep.sh" --no-prod
good_ssh > "$T/ssh"; rm -f "$T/curl-livekit"
expect "upkeep: an unreadable LiveKit release list is unknown, never ok" 2 '^livekit: unknown: could not read' -- "$SH/upkeep.sh" --no-prod
printf '200\n{"message":"API rate limit exceeded"}' > "$T/curl-livekit"
expect "upkeep: a release list without a version is unknown" 2 '^livekit: unknown: could not read' -- "$SH/upkeep.sh" --no-prod
printf '200\n{"tag_name":"v1.14.1"}' > "$T/curl-livekit"
good_ssh | sed 's#^RUN:auth .*#RUN:auth supabase/gotrue:v2.180.0#' > "$T/ssh"
expect "upkeep: a hand-changed image warns" 1 'running a different image than pinned: auth=supabase/gotrue:v2.180.0' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's#^RUN:auth .*#RUN:auth supabase/postgres:17.6.1.136#' > "$T/ssh"
expect "upkeep: a service on ANOTHER service's pinned image warns" 1 'auth=supabase/postgres:17.6.1.136' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed '/^RUN:/d' > "$T/ssh"
expect "upkeep: a fully stopped stack warns (empty run list, NR==FNR trap)" 1 'not running: auth db caddy|not running: ' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed '/^PIN:/d' > "$T/ssh"
expect "upkeep: no pinned services listed is unknown" 2 'listed no pinned services' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed '/^RUN:caddy/d' > "$T/ssh"
expect "upkeep: a stopped service warns" 1 'not running: caddy' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's/^APT:1;0/APT:5;3/' > "$T/ssh"
expect "upkeep: pending security updates warn" 1 '^os: warn: 3 security updates pending of 5' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's/^UU:enabled/UU:disabled/' > "$T/ssh"
expect "upkeep: disabled unattended-upgrades warns" 1 'unattended-upgrades is disabled' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's/^REBOOT:no/REBOOT:yes linux-image-6.8 /' > "$T/ssh"
expect "upkeep: pending reboot warns with its packages" 1 'reboot pending for: linux-image-6.8' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's/^APTAGE:0/APTAGE:9/' > "$T/ssh"
expect "upkeep: stale package lists warn (0 pending would be meaningless)" 1 'package lists are 9 days old' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed 's/^APT:1;0/APT:5;3 foo/' > "$T/ssh"
expect "upkeep: a garbled apt count is unknown, never ok" 2 '^os: unknown: apt-check gave no count' -- "$SH/upkeep.sh" --no-prod
good_ssh | sed '/^END:ok/d' > "$T/ssh"
expect "upkeep: a session cut short is unknown, never ok" 2 '^images: unknown: ssh' -- "$SH/upkeep.sh" --no-prod
good_ssh > "$T/ssh"
printf '200\n## 2026-10-16\n- b:2.0\n- c:3.0\n## 2026-09-01\n- d:1.1\n## 2026-08-03\n- a:1.0\n' > "$T/curl-upstream"
expect "upkeep: upstream ahead of the pin warns with the change count" 1 'pinned 2026-08-03, upstream 2026-10-16: 3 image changes' -- "$SH/upkeep.sh" --no-prod
printf '200\n## 2026-08-03\n- a:1.0\n' > "$T/curl-upstream"
printf '201\n[{"ok":1}]' > "$T/curl-hosted"
expect "upkeep: hosted TEST switched on warns" 1 '^hosted: warn: hosted TEST is switched on' -- "$SH/upkeep.sh" --no-prod
printf '400\n{"message":"Database is possibly not accessible at the moment"}' > "$T/curl-hosted"
printf 'VITE_SUPABASE_URL="https://hostedref.supabase.co"\nSUPABASE_TEST_WRITE_TOKEN="sbp_fake"\n' > "$T/env"
expect "upkeep: quoted .env.local values still work" 2 '^hosted: ok' -- "$SH/upkeep.sh" --no-prod
printf 'VITE_SUPABASE_URL=https://besjtuodziykmjidubzw.supabase.co\nSUPABASE_TEST_WRITE_TOKEN=sbp_fake\n' > "$T/env"
expect "upkeep: a prod ref in .env.local is refused" 2 'names the prod project; refusing' -- "$SH/upkeep.sh" --no-prod

# --- email_template_drift.py ------------------------------------------------------------------------
P="https://claritypledge.com/auth/verify"
mkdir -p "$T/vm"
python3 -I - "$T" "$P" <<'EOF'
import json, sys
sys.path.insert(0, "")
t, p = sys.argv[1], sys.argv[2]
prod = {"mailer_templates_magic_link_content": f'<a href="{p}?x">ML</a>',
        "mailer_templates_confirmation_content": f'<a href="{p}?y">CF</a>'}
json.dump(prod, open(f"{t}/prod.json", "w"))
EOF
PY="$SH/lib/email_template_drift.py"
LOCAL='{{ if ge (len .RedirectTo) 21 }}{{ if eq (slice .RedirectTo 0 17) "http://localhost:" }}{{ slice .RedirectTo 0 21 }}{{ else if and (ge (len .RedirectTo) 34) (eq (slice .RedirectTo 0 34) "https://app-test.claritypledge.com") }}https://app-test.claritypledge.com{{ else }}http://localhost:5001{{ end }}{{ else }}http://localhost:5001{{ end }}/auth/verify'
printf '<a href="%s?x">ML</a>' "$LOCAL" > "$T/vm/magic_link.html"; printf '<a href="%s?y">CF</a>' "$LOCAL" > "$T/vm/confirmation.html"
expect "templates: rewritten prod equals the VM copy" 0 '^templates: ok: 2 templates match prod' -- python3 -I "$PY" "$T/prod.json" "$T/vm"
printf '<a href="%s?y">CHANGED</a>' "$LOCAL" > "$T/vm/confirmation.html"
expect "templates: any other difference is drift" 1 'differs from prod: confirmation.html' -- python3 -I "$PY" "$T/prod.json" "$T/vm"
rm "$T/vm/confirmation.html"
expect "templates: a missing VM copy is unknown" 2 'could not read confirmation.html' -- python3 -I "$PY" "$T/prod.json" "$T/vm"
echo 'not json' > "$T/prod.json"
expect "templates: unreadable prod config is unknown" 2 'prod config unreadable' -- python3 -I "$PY" "$T/prod.json" "$T/vm"

echo "---"; echo "p1584: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
