/**
 * @file p1882-room-calls.ts
 * @description P1882: runs scripts/selfhosted/livekit/room-calls/index.ts once inside TEST's own functions container, so
 * the engine's room API is reached from the place `call-pass` reaches it. The container's own service is untouched: a
 * second edge-runtime starts on loopback, answers one request and is stopped, and its files are removed even on failure.
 * The key travels on stdin into a 600 file, never in an argument and never into output.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SERVICE = path.join(ROOT, 'scripts/selfhosted/livekit/room-calls/index.ts');
const SSH = ['compute', 'ssh', 'cp-test-supabase', '--project=gen-lang-client-0869694595', '--zone=asia-southeast1-a', '--tunnel-through-iap', '--quiet', '--command', 'sudo bash -s'];

export interface RoomCallStep { call: string; ok: boolean; ms: number; saw?: string; error?: string }
export interface RoomCallEngine { url: string; apiKey: string; apiSecret: string }

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

export async function roomCalls(engine: RoomCallEngine, req: { phase: 'create' | 'act'; room: string; a?: string; b?: string }): Promise<RoomCallStep[]> {
  const body = JSON.stringify(req);
  const env = `P1882_URL=${engine.url}\nP1882_KEY=${engine.apiKey}\nP1882_SECRET=${engine.apiSecret}\n`;
  const script = `set -euo pipefail
umask 077
C=supabase-edge-functions; T=/tmp/p1882-$$; D="$(mktemp -d)"
trap 'docker exec "$C" sh -c "kill \\$(cat $T/pid 2>/dev/null) 2>/dev/null; rm -rf $T" || true; rm -rf "$D"' EXIT
mkdir "$D/svc"
printf '%s' '${b64(fs.readFileSync(SERVICE, 'utf8'))}' | base64 -d > "$D/svc/index.ts"
printf '%s' '${b64(env)}' | base64 -d > "$D/env"
printf '%s' '${b64(body)}' | base64 -d > "$D/body"
PORT=$((20000 + RANDOM % 9000))
docker exec "$C" mkdir -p "$T"
docker cp -q "$D/svc" "$C:$T/svc"; docker cp -q "$D/body" "$C:$T/body"
docker exec "$C" cp /home/deno/functions/call-pass/engine.ts /home/deno/functions/call-pass/token.ts "$T/svc/"
docker exec -d --env-file "$D/env" "$C" sh -c "echo \\$\\$ > $T/pid; exec edge-runtime start -i 127.0.0.1 -p $PORT --main-service $T/svc > $T/log 2>&1"
docker exec -i "$C" bash -s <<IN
for i in \\$(seq 60); do (exec 3<>/dev/tcp/127.0.0.1/$PORT) 2>/dev/null && break; sleep 0.25; done
exec 3<>/dev/tcp/127.0.0.1/$PORT || { tail -n 5 $T/log >&2; exit 1; }
printf 'POST / HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\nContent-Type: application/json\\r\\nContent-Length: %s\\r\\n\\r\\n' "\\$(wc -c < $T/body)" >&3
cat $T/body >&3
timeout 60 cat <&3
IN
`;
  const { code, out, err } = await new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
    const p = spawn('gcloud', SSH, { env: { ...process.env, PATH: `/opt/homebrew/share/google-cloud-sdk/bin:${process.env.PATH}` }, timeout: 120_000 });
    let o = ''; let e = '';
    p.stdout.on('data', (d) => { o += d; });
    p.stderr.on('data', (d) => { e += d; });
    p.on('error', reject);
    p.on('close', (c) => resolve({ code: c, out: o, err: e }));
    p.stdin.end(script);
  });
  const json = out.match(/\{"steps":.*\}/s);
  if (!json) {
    const why = `${err}\n${out}`.replaceAll(engine.apiSecret, '[secret]').replaceAll(engine.apiKey, '[key]').split('\n').filter((l) => l.trim() && !/numpy|increasing_the_tcp|^WARNING/i.test(l)).slice(-6).join(' / ');
    throw new Error(`room calls (${req.phase}) gave no answer from the functions container (exit ${code}): ${why}`);
  }
  return (JSON.parse(json[0]) as { steps: RoomCallStep[] }).steps;
}
