#!/usr/bin/env node
/**
 * livekit-switch.mjs: point TEST's calls at our own LiveKit server, or back at LiveKit Cloud's TEST project, while no
 * test can be in a call (P1882).
 *
 *   node scripts/selfhosted/livekit-switch.mjs self|cloud [--wait-min 30] [-- <command to run before letting go>]
 *
 * It takes TEST for itself (an exclusive admission, the one a server-wide spec takes), waits until no call is running
 * so the sweep has closed the old engine's rooms, runs livekit.sh switch, then the command after `--`, if any: the
 * proof that a call works. The slots are released only after that. If the switch or the proof fails, TEST is put back
 * on the engine it used before, and this exits 1.
 *
 * Exit: 0 switched and proven; 1 failed (the text says which engine TEST uses now); 2 wrong use; 75 TEST stayed busy.
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireSlot } from '../lib/e2e-slot-lock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LK = path.join(HERE, 'livekit.sh');

export function parseArgs(argv) {
  const cut = argv.indexOf('--');
  const own = cut < 0 ? argv : argv.slice(0, cut);
  const proof = cut < 0 ? [] : argv.slice(cut + 1);
  const to = own[0];
  if (to !== 'self' && to !== 'cloud') return { error: 'name the engine: self or cloud' };
  if (cut >= 0 && !proof.length) return { error: '-- needs a command after it' };
  let waitMin = 30;
  for (let i = 1; i < own.length; i++) {
    if (own[i] !== '--wait-min') return { error: `unknown argument ${own[i]}` };
    waitMin = Number(own[++i]);
    if (!Number.isFinite(waitMin) || waitMin < 0 || waitMin > 120) return { error: '--wait-min needs 0 to 120' };
  }
  return { to, waitMin, proof };
}

/**
 * The steps, with everything that touches a machine passed in (the unit test drives the failures).
 * deps: engine() 'self'|'cloud'|null, openCalls() number|null, doSwitch(to) boolean, prove() boolean, sleep(ms), log(text),
 *   stopped?() true once someone asked this run to stop.
 */
export async function runSwitch(to, deps, { drainTries = 40, drainMs = 15_000 } = {}) {
  const from = await deps.engine();
  if (from === null) { deps.log('could not read which engine TEST uses, or it is neither of the two (livekit.sh status says); nothing was changed'); return 1; }
  let open = null;
  for (let i = 0; i < drainTries && !deps.stopped?.(); i++) {
    open = await deps.openCalls();
    if (open === 0) break;
    deps.log(open === null ? 'could not count the running calls; trying again' : `${open} call(s) still running; waiting for the sweep to close them`);
    await deps.sleep(drainMs);
  }
  if (deps.stopped?.()) { deps.log('stopped before the switch; nothing was changed'); return 1; }
  if (open !== 0) { deps.log('calls were still running, or could not be counted; nothing was changed'); return 1; }
  if (await deps.doSwitch(to)) {
    if (deps.stopped?.()) deps.log('stopped before the proof');
    else if (await deps.prove()) { deps.log(`done: TEST calls use ${to}`); return 0; }
    else deps.log('the proof failed');
  } else deps.log('the switch failed');
  if (from === to) { deps.log(`TEST was on ${from} before too, so there is nothing to go back to`); return 1; }
  deps.log((await deps.doSwitch(from)) ? `TEST is back on ${from}` : `GOING BACK FAILED: run scripts/selfhosted/livekit.sh status, then this script with ${from}`);
  return 1;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.error) { console.error(`livekit-switch: ${a.error}`); process.exit(2); }
  const log = (t) => console.log(`livekit-switch: ${t}`);
  const slot = acquireSlot({ worktree: 'livekit-switch', branch: `to ${a.to}`, pid: process.pid, machine: os.hostname() },
    { envName: 'main', exclusive: true, waitMs: a.waitMin * 60_000 });
  if (!slot.held) { log(`TEST stayed busy (${slot.blockers.join('; ')}); nothing was changed`); process.exit(75); }
  // Losing the hold mid-switch must not kill this process halfway through a recreate: say it and finish.
  slot.startHeartbeat({ onLost: (_ticket, why) => log(`WARNING: the hold on TEST was lost (${why}); another run may have started`) });
  log('every TEST slot is held');
  // Dying here would leave TEST half switched and its slots held. Ctrl-C also stops the running step, which then counts
  // as failed, so the normal way back runs and the slots are released.
  let stopped = false;
  const onStop = () => { stopped = true; log('asked to stop: nothing changes if the switch has not begun, otherwise TEST goes back. Please wait'); };
  process.on('SIGINT', onStop);
  process.on('SIGTERM', onStop);
  // Never spawnSync here: it stops the heartbeat, and the machine would give the slots away after four minutes.
  const sh = (cmd, args, { show = false, env = process.env } = {}) => new Promise((resolve) => {
    const c = spawn(cmd, args, { stdio: ['ignore', show ? 'inherit' : 'pipe', 'inherit'], env });
    let stdout = '';
    c.stdout?.on('data', (d) => { stdout += d; });
    c.on('error', () => resolve({ status: -1, stdout }));
    c.on('close', (status) => resolve({ status, stdout }));
  });
  const deps = {
    log,
    stopped: () => stopped,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    engine: async () => /^engine: (self|cloud):/m.exec((await sh('bash', [LK, 'status'])).stdout)?.[1] ?? null,
    openCalls: async () => {
      const r = await sh('bash', [LK, 'open-calls']);
      const m = /^open: (\d+)$/m.exec(r.stdout);
      return r.status === 0 && m ? Number(m[1]) : null;
    },
    doSwitch: async (to) => (await sh('bash', [LK, 'switch', to], { show: true, env: { ...process.env, CP_LIVEKIT_SLOTS_HELD: '1' } })).status === 0,
    prove: async () => {
      if (!a.proof.length) { log('no proof command was given: make one call before trusting this'); return true; }
      // The proof runs inside this hold, so it must not queue for a slot of its own, and it must expect this engine.
      const env = { ...process.env, P1882_ENGINE: a.to, E2E_TEST_DB_LOCK_HELD: String(process.pid), CP_E2E_ADMIT_TICKET: slot.ticket };
      return (await sh(a.proof[0], a.proof.slice(1), { show: true, env })).status === 0;
    },
  };
  return runSwitch(a.to, deps).finally(() => slot.release()).then((code) => process.exit(code));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  Promise.resolve(main()).catch((e) => { console.error(`livekit-switch: ${e.message}`); process.exit(1); });
}
