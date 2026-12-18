#!/usr/bin/env bash
# scripts/selfhosted/livekit.sh — our own LiveKit server for TEST calls, on the self-hosted TEST machine (P1882)
#
#   livekit.sh install              install or update the server to what scripts/selfhosted/livekit/ says: firewall
#                                   rule, config, key pair (made once, on the machine), container, Caddy site. Idempotent.
#                                   An update of the pinned version is the same command. Changes nothing about which
#                                   engine TEST uses.
#   livekit.sh status               which engine TEST uses, and whether our server answers. Read-only.
#   livekit.sh switch self|cloud    point TEST's calls at our server, or back at LiveKit Cloud's TEST project (rollback).
#                                   Refuses unless CP_LIVEKIT_SLOTS_HELD=1: hold every TEST slot first, so no test is
#                                   in a call while the engine changes (scripts/selfhosted/livekit-switch.mjs does both).
#   livekit.sh open-calls           how many TEST calls still run or still have a room the sweep has not closed. Read-only.
#   livekit.sh reset-counter        set TEST's own call counters for this month back to 0, when the hourly check says its
#                                   monthly stop is near. TEST only; the limits stay as they are.
#   livekit.sh remove               take the server off the machine again. Refuses while TEST uses it.
#
# Never touches prod: the only targets are the TEST machine and this Mac's TEST secrets file.
# The two engines' values live in ~/.config/cp-selfhosted-test/livekit-{self,cloud}.env (600), never printed.
# Output contract (shell-safety.md): no redirect or pipe tokens in status lines.
set -euo pipefail

GCP_PROJECT="gen-lang-client-0869694595"; VM="cp-test-supabase"; ZONE="asia-southeast1-a"
FW_RULE="cp-test-supabase-allow-livekit"
LK_HOST="livekit.136-85-1-126.sslip.io"
CLOUD_TEST_HOST_SHA256="df1ba34ce0ea1300c296fb16827a5e63f07572d55f7ccca5b1eb1d0c23ae43e1"   # the same value as scripts/lib/p1882-engine.mjs
HERE="$(cd "$(dirname "$0")" && pwd)"; SRC="$HERE/livekit"
CONF="${CP_SELFHOSTED_CONF:-$HOME/.config/cp-selfhosted-test}"
FN_ENV="$CONF/functions.env"; SELF_ENV="$CONF/livekit-self.env"; CLOUD_ENV="$CONF/livekit-cloud.env"
NAMES=(LIVEKIT_URL LIVEKIT_API_KEY LIVEKIT_API_SECRET)
command -v gcloud >/dev/null 2>&1 || PATH="/opt/homebrew/share/google-cloud-sdk/bin:$PATH"
G=(--project="$GCP_PROJECT" --zone="$ZONE")

die() { echo "livekit: $1" >&2; exit 1; }
vm_run() { gcloud compute ssh "$VM" "${G[@]}" --tunnel-through-iap --quiet --command 'sudo bash -s' \
  2> >(grep -v -i -E 'numpy|increasing_the_tcp|^WARNING:|^$' >&2); }

# One value of a KEY=value file; the last line wins, as docker reads an env file.
val() { sed -n "s/^$2=//p" "$1" | tail -n 1; }
sha_of() { printf '%s' "$1" | shasum -a 256 | cut -c1-64; }
host_of() { sed -E 's#^wss?://##; s#[/:].*$##' <<< "$1"; }

# Both engine files must be complete, 600, and name the kind of host they are for, so a swapped or half-written file
# can never send one server's key to the other.
check_engine_file() { # self|cloud file
  local kind="$1" f="$2" n h
  [ -f "$f" ] || die "$f is missing"
  [ "$(stat -f '%Lp' "$f" 2>/dev/null || stat -c '%a' "$f")" = 600 ] || die "$f must be mode 600"
  for n in "${NAMES[@]}"; do [ -n "$(val "$f" "$n")" ] || die "$f has no $n"; done
  # wss and a bare host, nothing else: the same rule as hostRefusal in scripts/lib/p1882-engine.mjs.
  [[ "$(val "$f" LIVEKIT_URL)" =~ ^wss://[a-z0-9.-]+/?$ ]] || die "$f: LIVEKIT_URL must be wss://host with nothing else"
  h="$(host_of "$(val "$f" LIVEKIT_URL)")"
  case "$kind" in
    self) [ "$h" = "$LK_HOST" ] || die "$f does not name our own server" ;;
    # By hash, so the host stays out of this public file. The prod project's host fails here.
    cloud) [ "$(sha_of "$h")" = "$CLOUD_TEST_HOST_SHA256" ] || die "$f does not name LiveKit Cloud's TEST project" ;;
  esac
}

# The engine host the RUNNING functions container uses (host only, never a key).
running_engine_host() {
  vm_run <<'REMOTE'
set -euo pipefail
docker inspect supabase-edge-functions --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | sed -n 's/^LIVEKIT_URL=//p' | tail -n 1 | sed -E 's#^wss?://##; s#[/:].*$##'
REMOTE
}

cmd_install() {
  [ -f "$SRC/livekit.yaml" ] && [ -f "$SRC/compose-service.yml" ] && [ -f "$SRC/site.caddy" ] || die "$SRC is incomplete"

  # The firewall: exactly the three media ports, this machine's tag only.
  if ! gcloud compute firewall-rules describe "$FW_RULE" --project="$GCP_PROJECT" >/dev/null 2>&1; then
    gcloud compute firewall-rules create "$FW_RULE" --project="$GCP_PROJECT" --network=default --direction=INGRESS \
      --priority=1000 --action=ALLOW --rules=udp:7882,udp:3478,tcp:7881 --source-ranges=0.0.0.0/0 \
      --target-tags=cp-test-supabase --description="P1882: LiveKit media and relay for TEST calls" --quiet >/dev/null
  fi
  echo "firewall: ok: $FW_RULE"

  local tgz; tgz="$(mktemp)"; trap 'rm -f "$tgz"' RETURN
  COPYFILE_DISABLE=1 tar --no-xattrs -C "$SRC" -czf "$tgz" livekit.yaml compose-service.yml site.caddy
  { echo "TGZ='$(base64 < "$tgz" | tr -d '\n')'"; cat <<'REMOTE'
set -euo pipefail
cd /opt/supabase/docker
# Parallel lanes refuse any container lanectl does not classify, so its update comes first (lane.py vm-install).
grep -q "f'livekit\." /opt/supabase/lanes/bin/lanectl.py || { echo "livekit: lanectl on the machine does not know this container yet; run lane.py vm-install first" >&2; exit 1; }
in="$(mktemp -d)"; trap 'rm -rf "$in"' EXIT
printf '%s' "$TGZ" | base64 -d | tar -xzf - -C "$in"

install -d -m 700 -o root -g root livekit
cfg_changed=0
cmp -s "$in/livekit.yaml" livekit/livekit.yaml || { install -m 600 -o root -g root "$in/livekit.yaml" livekit/livekit.yaml; cfg_changed=1; }
if [ ! -s livekit/keys.yaml ]; then
  (umask 177; printf 'API%s: %s\n' "$(openssl rand -hex 6)" "$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-43)" > livekit/keys.yaml)
  cfg_changed=1; echo "keys: new key pair made on the machine"
fi

# The compose block, between its markers; validated before it replaces the live file.
python3 - "$in" <<'PY'
import re, sys
def put(text, block, where):
    b, e = block.strip('\n').split('\n')[0].split('(')[0].strip(), block.strip('\n').split('\n')[-1].strip()
    lines, out, skip = text.split('\n'), [], False
    for l in lines:
        if l.strip().startswith(b): skip = True
        if not skip: out.append(l)
        if l.strip() == e: skip = False
    if skip: sys.exit('livekit: a begin marker has no end marker; fix the file by hand')
    i = where(out)
    return '\n'.join(out[:i] + block.strip('\n').split('\n') + out[i:])
d = sys.argv[1]
o = open('docker-compose.override.yml').read()
# Last service: just before the top-level "volumes:" key.
open(d + '/override.yml', 'w').write(put(o, open(d + '/compose-service.yml').read(), lambda ls: ls.index('volumes:')))
c = open('Caddyfile.cp').read()
open(d + '/Caddyfile', 'w').write(put(c, open(d + '/site.caddy').read(), lambda ls: ls.index('import /data/cp-lanes/*.caddy')))
PY
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
if ! cmp -s "$in/override.yml" docker-compose.override.yml; then
  docker compose --project-directory . -f docker-compose.yml -f "$in/override.yml" config --quiet
  cp -p docker-compose.override.yml "docker-compose.override.yml.pre-p1882-$stamp"
  cat "$in/override.yml" > docker-compose.override.yml
fi
[ "$(docker compose config --services | grep -cx livekit)" = 1 ] || { echo "livekit: the compose stack does not list the service" >&2; exit 1; }
docker compose pull --quiet livekit
# --no-deps and one name: no other container is touched. A config-only change needs a restart, the mount is live.
before="$(docker inspect cp-test-livekit --format '{{.Id}}' 2>/dev/null || true)"
docker compose up -d --no-deps livekit 2>&1 | tail -n 2
if [ "$cfg_changed" = 1 ] && [ "$before" = "$(docker inspect cp-test-livekit --format '{{.Id}}')" ]; then docker compose restart livekit 2>&1 | tail -n 1; fi
for _ in $(seq 30); do curl -sf -m 2 -o /dev/null http://127.0.0.1:7880/ && break; sleep 1; done
curl -sf -m 2 -o /dev/null http://127.0.0.1:7880/ || { echo "livekit: the server does not answer on 7880" >&2; docker logs --tail 20 cp-test-livekit >&2; exit 1; }
echo "container: ok: $(docker inspect cp-test-livekit --format '{{.Config.Image}}')"

# Caddy: validated first, written in place (the container mounts this one file), then reloaded, never restarted.
if ! cmp -s "$in/Caddyfile" Caddyfile.cp; then
  docker cp "$in/Caddyfile" cp-test-caddy:/data/.candidate-p1882 >/dev/null 2>&1
  docker exec cp-test-caddy caddy validate --config /data/.candidate-p1882 --adapter caddyfile >/dev/null 2>&1 \
    || { docker exec cp-test-caddy rm -f /data/.candidate-p1882; echo "livekit: Caddy refuses the new configuration; nothing changed there" >&2; exit 1; }
  docker exec cp-test-caddy rm -f /data/.candidate-p1882
  cp -p Caddyfile.cp "Caddyfile.cp.pre-p1882-$stamp"
  cat "$in/Caddyfile" > Caddyfile.cp
  docker exec cp-test-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 \
    || { cat "Caddyfile.cp.pre-p1882-$stamp" > Caddyfile.cp; echo "livekit: Caddy would not reload; its file is put back" >&2; exit 1; }
fi
echo "caddy: ok: site present"
REMOTE
  } | vm_run

  # The Mac's copy of the key pair, for the switch and the test helper. Never printed.
  (umask 177; { echo "LIVEKIT_URL=wss://$LK_HOST"; echo 'cat /opt/supabase/docker/livekit/keys.yaml' | vm_run \
    | sed -n -E 's/^(API[0-9a-f]+): ([A-Za-z0-9]+)$/LIVEKIT_API_KEY=\1\nLIVEKIT_API_SECRET=\2/p'; } > "$SELF_ENV.new")
  mv "$SELF_ENV.new" "$SELF_ENV"; check_engine_file self "$SELF_ENV"
  # LiveKit Cloud's TEST values, saved while TEST still uses them: the release check and the rollback need them.
  if [ ! -f "$CLOUD_ENV" ]; then
    [ "$(sha_of "$(host_of "$(val "$FN_ENV" LIVEKIT_URL)")")" = "$CLOUD_TEST_HOST_SHA256" ] \
      || die "the server is installed, but $CLOUD_ENV is missing and TEST no longer uses LiveKit Cloud: copy that file from the Mac that has it"
    (umask 177; for n in "${NAMES[@]}"; do echo "$n=$(val "$FN_ENV" "$n")"; done > "$CLOUD_ENV.new")
    check_engine_file cloud "$CLOUD_ENV.new"; mv "$CLOUD_ENV.new" "$CLOUD_ENV"
  fi
  check_engine_file cloud "$CLOUD_ENV"
  cmd_status
}

cmd_status() {
  local code engine rc=0
  engine="$(running_engine_host || true)"
  case "$engine" in
    "$LK_HOST") echo "engine: self: TEST calls use $engine" ;;
    # The address itself is not printed: this output gets pasted into public places.
    *.livekit.cloud)
      if [ "$(sha_of "$engine")" = "$CLOUD_TEST_HOST_SHA256" ]; then echo "engine: cloud: TEST calls use LiveKit Cloud's TEST project"
      else echo "engine: wrong: TEST calls use a LiveKit Cloud project that is not TEST's"; rc=1; fi ;;
    *) echo "engine: unknown: could not read it from the running functions container"; rc=1 ;;
  esac
  # The certificate can take a few seconds the first time.
  for _ in 1 2 3 4 5 6; do code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$LK_HOST/" || true)"; [ "$code" = 200 ] && break; sleep 5; done
  if [ "$code" = 200 ]; then echo "server: ok: https://$LK_HOST answers"; else echo "server: warn: https://$LK_HOST answered ${code:-nothing}"; rc=1; fi
  return "$rc"
}

cmd_switch() {
  local to="${1:-}" src want got
  case "$to" in self) src="$SELF_ENV" ;; cloud) src="$CLOUD_ENV" ;; *) die "switch needs self or cloud" ;; esac
  [ "${CP_LIVEKIT_SLOTS_HELD:-}" = 1 ] || die "switch: hold every TEST slot first; run scripts/selfhosted/livekit-switch.mjs $to"
  check_engine_file "$to" "$src"
  [ -f "$FN_ENV" ] || die "$FN_ENV is missing"
  # The functions container is recreated here, as a deploy does, so take the deploy lock.
  # shellcheck source=lib/deploy-guard.sh
  source "$HERE/lib/deploy-guard.sh"
  dg_lock_acquire "$HERE/../.." 600 || exit 1
  trap 'dg_lock_release' EXIT
  # One copy of the secrets file, kept only if this switch does not finish, so switches do not pile up copies of secrets.
  cp -p "$FN_ENV" "$FN_ENV.pre-livekit"
  # All three together, every other line kept as it is. The values pass through files, never arguments.
  python3 - "$FN_ENV" "$src" <<'PY'
import os, re, sys
fn, src = sys.argv[1:]
names = ('LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET')
new = dict(l.rstrip('\n').split('=', 1) for l in open(src) if '=' in l)
out, done = [], set()
for l in open(fn).read().split('\n'):
    m = re.match(r'([A-Z0-9_]+)=', l)
    if m and m.group(1) in names:
        if m.group(1) in done: continue
        done.add(m.group(1)); l = f'{m.group(1)}={new[m.group(1)]}'
    out.append(l)
if done != set(names): sys.exit('livekit: the TEST secrets file does not hold all three LIVEKIT_ names')
fd = os.open(fn + '.new', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w') as f: f.write('\n'.join(out))
os.replace(fn + '.new', fn)
PY
  "$HERE/deploy-functions.sh" --secrets
  want="$(host_of "$(val "$src" LIVEKIT_URL)")"; got="$(running_engine_host || true)"
  [ "$got" = "$want" ] || die "switch: the running functions container does not use the $to engine (livekit.sh status says which)"
  rm -f "$FN_ENV.pre-livekit"
  if [ "$to" = self ]; then echo "switched: ok: TEST calls use $got"; else echo "switched: ok: TEST calls use LiveKit Cloud's TEST project"; fi
}

# A call that ended less than 30 s before the last good sweep still counts: only a sweep after it proves its room is gone.
# With no good sweep on record at all, every call ever ended counts, so a switch waits instead of passing on no evidence.
cmd_open_calls() {
  vm_run <<'REMOTE'
set -euo pipefail
n="$(docker exec supabase-db psql -U postgres -At -c 'select count(*) from public.chat_calls c where c.ended_at is null or c.ended_at + interval '"'30 seconds'"' > coalesce((select s.last_ok_at from public.chat_call_sweep_state s), '"'-infinity'"'::timestamptz)')"
[[ "$n" =~ ^[0-9]+$ ]] || { echo "livekit: could not count the running calls" >&2; exit 1; }
echo "open: $n"
REMOTE
}

cmd_reset_counter() {
  vm_run <<'REMOTE'
set -euo pipefail
docker exec -i supabase-db psql -U postgres -v ON_ERROR_STOP=1 -At -F' ' <<'SQL' | sed -n -E 's/^([0-9]+) ([0-9.]+)$/reset: ok: TEST counted \1 minutes and \2 MB this month; both are 0 now/p; s/^none$/reset: ok: nothing is counted this month yet/p'
BEGIN;
SELECT minutes, mb FROM public.chat_call_meter WHERE month = public._chat_call_month() FOR UPDATE;
SELECT 'none' WHERE NOT EXISTS (SELECT 1 FROM public.chat_call_meter WHERE month = public._chat_call_month());
UPDATE public.chat_call_meter SET minutes = 0, mb = 0 WHERE month = public._chat_call_month();
COMMIT;
SQL
REMOTE
}

cmd_remove() {
  [ "$(running_engine_host || true)" != "$LK_HOST" ] || die "remove: TEST still uses this server; switch to cloud first"
  vm_run <<'REMOTE'
set -euo pipefail
cd /opt/supabase/docker
docker compose rm -sf livekit 2>&1 | tail -n 1
python3 - <<'PY'
for p in ('docker-compose.override.yml', 'Caddyfile.cp'):
    out, skip = [], False
    for l in open(p).read().split('\n'):
        if l.strip().startswith('# P1882 livekit: begin'): skip = True
        if not skip: out.append(l)
        if l.strip() == '# P1882 livekit: end': skip = False
    assert not skip, p
    with open(p, 'r+') as f: f.seek(0); f.write('\n'.join(out)); f.truncate()
PY
docker compose config --quiet
docker exec cp-test-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1
echo "removed: container, compose block and Caddy site"
REMOTE
  gcloud compute firewall-rules delete "$FW_RULE" --project="$GCP_PROJECT" --quiet >/dev/null
  echo "removed: firewall rule $FW_RULE"
}

case "${1:-}" in
  install) cmd_install ;;
  status) cmd_status ;;
  switch) cmd_switch "${2:-}" ;;
  open-calls) cmd_open_calls ;;
  reset-counter) cmd_reset_counter ;;
  remove) cmd_remove ;;
  *) sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
esac
