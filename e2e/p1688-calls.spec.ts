/**
 * @file p1688-calls.spec.ts
 * @description P1688: the development call page (/tree/calls) in real Chromium, two and three simulated
 * people against the real call engine on TEST. Chromium's stand-in microphone (a steady tone) and camera are
 * the "people". It spends real engine participant-minutes, so it is OPT-IN:
 *
 *   P1688_LIVE=1 npx playwright test --project=chromium --retries=0 e2e/p1688-calls.spec.ts
 *
 * Setup mirrors e2e/integration/p1688-call-pass.spec.ts: the test-target guard first, three users in one
 * test organisation (so the organisation's group chat holds all three), the switch turned on with the
 * service role for that chat only, and cleanup that registers every id the moment it exists, turns the switch
 * off first, attempts every step and throws one aggregated error of step names.
 *
 * Passes never reach test output: every console or page error is sanitised before it is stored or printed,
 * and no raw URL is printed. "Hears the other" is proven from the browser's own WebRTC statistics (inbound
 * audio energy), not from a mark on the page. Screenshots go to test-results/p1688-shots (git-ignored).
 *
 * Cases 1 to 10 use the steady tone. Cases 11 to 15 (founder decision B, 2026-11-19: permanent regression tests for
 * the call logic step two reuses) also use the tone, with a time limit on every step. The cases in "speaking stand-in
 * microphone" run in a second browser whose microphone is the fixed script spoken by macOS `say`, because a tone
 * transcribes to nothing; they read the transcript rows of the capture room each case opened.
 */
import { test, expect, type Browser, type BrowserContext, type ConsoleMessage, type Locator, type Page, type Request } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, forgetTestSession, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership } from './helpers/test-organization';
import { RUN } from './helpers/test-chat';
import { ARCHIVE_CEILING, capArchiveTraffic, LEAK_CUTOFF, SCRIPT, words, within, writeSpeechWav } from './helpers/p1688-proof';
import { CALL_MUTE_STORAGE_KEY } from '../src/lib/audio/call-mute-signal';

const LIVE = process.env.P1688_LIVE === '1';
const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1688-shots';
/** End keeps the bar until the queued archive is saved, for up to 90 s (END_CAP_MS, src/lib/audio-upload-budget.ts): waits allow that and 5 s more. */
const END_WAIT_MS = 95_000;

/**
 * P1802: a capture's slice numbers in sending order, against how many recorders its page started. Each recorder numbers its
 * slices from 0 (slice-recorder.ts), so a restart (the resume after a mute, as after a Pause) begins a new run; the server
 * only range-checks the number. A number sent twice within one recorder, or more runs than recorders, is a slice sent
 * twice. Returns what is wrong, or nothing.
 */
function sliceRunProblems(seqs: number[], recorders: number): string[] {
  const runs: number[][] = [];
  for (const n of seqs) {
    const run = runs[runs.length - 1];
    if (n === 0 || !run) runs.push([n]);
    else run.push(n);
  }
  const problems = runs.filter((run) => run.some((n, i) => i > 0 && n <= run[i - 1])).map((run) => `a number repeated or out of order in ${JSON.stringify(run)}`);
  if (runs.length > recorders) problems.push(`${runs.length} runs from ${recorders} recorder(s)`);
  return problems;
}

/** Strips anything that could be a pass or a URL from text that is about to be stored or printed. */
function clean(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/wss?:\/\/\S+/gi, '[url]')
    .replace(/access_token=[^&\s"']*/gi, 'access_token=[redacted]')
    .replace(/eyJ[\w-]*\.[\w-]*\.[\w-]*/g, '[token]')
    .replace(/eyJ[\w-]{10,}/g, '[token]')
    .replace(/(["']?(?:refresh_token|access_token|token)["']?\s*[:=]\s*)["']?[^"',\s}]+["']?/gi, '$1[redacted]')
    .slice(0, 400);
}

/**
 * Chromium's built-in stand-in microphone is a short beep now and then, too thin for the engine to call anyone
 * "speaking". A steady 440 Hz tone file (looped by the browser) is the stand-in voice instead.
 */
function writeToneWav(): string {
  // A folder of its own (removed in the last afterAll), so two runs never share or race on one file.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p1688-tone-'));
  const file = path.join(dir, 'steady-tone.wav');
  const rate = 48_000;
  const samples = rate * 4;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 0.6 * 32767), 44 + i * 2);
  try {
    fs.writeFileSync(file, buf);
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return file;
}

// Only a worker process launches browsers and runs afterAll, which removes the folder: the runner process that only
// collects test titles (and `--list`) must not make one it would never remove.
const TONE = LIVE && process.env.TEST_WORKER_INDEX !== undefined ? writeToneWav() : '';
// A worker that dies before afterAll still leaves nothing behind.
if (TONE) process.once('exit', () => fs.rmSync(path.dirname(TONE), { recursive: true, force: true }));

test.use({
  // The shared config records a trace on a first retry, video and screenshots on failure: any of those would retain
  // the pass response and connection details. Off for this suite (the deliberate screenshots in case 10 show no pass).
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(TONE ? [`--use-file-for-fake-audio-capture=${TONE}`] : [])],
  },
});

/** What the init script leaves on each page. */
interface Probe {
  pcs: RTCPeerConnection[];
  tracks: MediaStreamTrack[];
  /** Every 13 s repeating timer the page starts (the slice recorder's beat), with the page-clock time of each tick. */
  sliceTimers: Array<{ createdAt: number; ticks: number[]; clearedAt?: number }>;
  /** Audio deliveries from the capture tap (the `pcm-tap` worklet) loud enough to show on the meter: RMS 0.0032 or more, its first step (capture-level-meter.tsx: 1 of 5 steps from -54 dB over 40 dB). */
  loudTaps: number;
  /** Capture taps (`pcm-tap` worklet nodes) the page has made: a capture that restarts makes a new one. */
  tapNodes: number;
  /** Every delivery of each capture tap, loud or not, by tap in the order made: a stopped tap's count stays fixed. */
  tapDeliveries: number[];
  /** Per capture tap, when it was first disconnected (the recorder's stop()), on the page clock. */
  tapStoppedAt: Array<number | undefined>;
}

/**
 * Runs in every page before its own scripts: keeps every peer connection the page makes, and every media
 * track it is handed (from getUserMedia, and from track.clone()), so the test can read real statistics and
 * check that hardware really was released.
 */
function installProbe() {
  const probe: Probe = { pcs: [], tracks: [], sliceTimers: [], loudTaps: 0, tapNodes: 0, tapDeliveries: [], tapStoppedAt: [] };
  (window as unknown as { __p1688: Probe }).__p1688 = probe;
  const Orig = window.RTCPeerConnection;
  class Wrapped extends Orig {
    constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
      super(...args);
      probe.pcs.push(this);
    }
  }
  window.RTCPeerConnection = Wrapped;
  // The capture tap's own deliveries, counted beside the app's handler (a second listener on the same port; the app's
  // onmessage still gets every message): a meter still fading after the audio stopped draws, but adds none of these.
  const OrigNode = window.AudioWorkletNode;
  if (OrigNode) {
    class CountedNode extends OrigNode {
      constructor(...args: ConstructorParameters<typeof AudioWorkletNode>) {
        super(...args);
        if (args[1] !== 'pcm-tap') return;
        const index = probe.tapNodes;
        probe.tapNodes += 1;
        probe.tapDeliveries[index] = 0;
        // When the recorder's stop() disconnects this tap, on the page clock (the first disconnect only).
        const disconnect = this.disconnect.bind(this) as (...a: unknown[]) => void;
        this.disconnect = ((...a: unknown[]) => {
          probe.tapStoppedAt[index] ??= Date.now();
          disconnect(...a);
        }) as typeof this.disconnect;
        this.port.addEventListener('message', (e: MessageEvent) => {
          const d = e.data as unknown;
          if (!(d instanceof Float32Array) || d.length === 0) return;
          probe.tapDeliveries[index] += 1;
          let sum = 0;
          for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
          if (Math.sqrt(sum / d.length) >= 0.0032) probe.loudTaps += 1;
        });
      }
    }
    window.AudioWorkletNode = CountedNode;
  }
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    const stream = await gum(c);
    probe.tracks.push(...stream.getTracks());
    return stream;
  };
  // The slice recorder cuts each slice from the latest samples when its 13 s timer fires (SLICE_INTERVAL_MS,
  // slice-recorder.ts), so the tick time is when that slice's audio ends, read on the page's own clock.
  // Each slice timer by its handle, so a clearInterval of it (the recorder's stop()) is recorded on the page clock.
  const sliceHandles = new Map<number, Probe['sliceTimers'][number]>();
  const setRepeating = window.setInterval.bind(window);
  window.setInterval = ((fn: TimerHandler, ms?: number, ...rest: unknown[]) => {
    if (ms !== 13_000 || typeof fn !== 'function') return setRepeating(fn, ms, ...rest);
    const timer: Probe['sliceTimers'][number] = { createdAt: Date.now(), ticks: [] };
    probe.sliceTimers.push(timer);
    const handle = setRepeating((...args: unknown[]) => {
      timer.ticks.push(Date.now());
      (fn as (...a: unknown[]) => void)(...args);
    }, ms, ...rest);
    sliceHandles.set(handle, timer);
    return handle;
  }) as typeof window.setInterval;
  const clearRepeating = window.clearInterval.bind(window);
  window.clearInterval = ((id?: number) => {
    const timer = id === undefined ? undefined : sliceHandles.get(id);
    if (timer && timer.clearedAt === undefined) timer.clearedAt = Date.now();
    clearRepeating(id);
  }) as typeof window.clearInterval;
  const clone = MediaStreamTrack.prototype.clone;
  MediaStreamTrack.prototype.clone = function patched(this: MediaStreamTrack) {
    const copy = clone.call(this);
    probe.tracks.push(copy);
    return copy;
  };
}

test.describe('P1688 call page (live engine, TEST project)', () => {
  test.skip(!LIVE, 'opt-in: spends real call-engine participant-minutes (P1688_LIVE=1)');
  // Retries pinned to 0 here, so the no-trace guarantee does not depend on the command line.
  // A case's limit covers its steps at slow but ordinary times plus a full End (END_WAIT_MS): case 9 at slow step times
  // is about 275 s and case 12 (pause and resume) the longest. Every step also has its own, larger limit; their sum
  // (about 660 s for case 12) would never end a hung case, so a case whose steps all run near those limits reaches this
  // one first, and Playwright's error then names the step it was in.
  test.describe.configure({ mode: 'serial', retries: 0, timeout: 420_000 });

  const users: TestUser[] = [];
  let orgId = '';
  let conv = '';
  const contexts: BrowserContext[] = [];
  const pages: Page[] = [];
  let consoleErrors: string[] = [];
  /** Rooms whose End request (end_transcribe_room_capture) a page has sent, whichever path sent it. */
  const roomEnds = new Set<string>();
  /** The server's 410 reasons for a room or seat that has ended (supabase/functions/transcribe-slice/handler.ts ERR). */
  const ENDED_REASONS = ['This room has ended', 'This capture has ended'];
  /** Refusal reasons still being read: settled before a case's pages close, so a verdict lands in the case that caused it. */
  const pendingChecks: Promise<void>[] = [];
  /** Set while afterEach closes the case's pages: a refusal whose answer can no longer be read then rests on its End. */
  let closing = false;
  /**
   * A console error a case expects on one page, decided on the event itself (its page, its resource URL, its text):
   * it is kept out of the case's errors and handed to the case instead. Cleared before each case.
   */
  const expectedLines = new Map<Page, (m: ConsoleMessage) => boolean>();

  const joinedAt = new Map<Page, number>();
  /** When each person's pages asked for a call pass: the server gives one person 12 in any 5 minutes (P1805). */
  const passesAsked = new Map<string, number[]>();
  const personOf = new Map<Page, string>();

  /** Counted from the run itself, printed once at the end (spec cost budget). */
  const stats = { passRequests: 0, tokenRequests: 0, usersCreated: 0, usersDeleted: 0, orgsCreated: 0, membershipsCreated: 0, transcriptsStarted: 0, joins: 0, participantSeconds: 0, hardStops: 0 };

  /** Every archive signing call, PUT and chunk-number call over the whole run, and how many the ceiling refused. */
  const archive = { signs: 0, puts: 0, reserves: 0, refused: 0 };
  let refusedBefore = 0;
  /** The archive counts when the case started: S1 and S2 check that their own capture's traffic was counted. */
  let archiveBefore = { ...archive };

  const userNamed = (i: number) => users[i];

  async function setSwitch(on: boolean) {
    const { error } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: on }).eq('id', conv);
    if (error) throw new Error(`setSwitch: ${error.message}`);
  }

  /** Adds this person's connected time to the total, once. */
  function endPerson(page: Page) {
    const at = joinedAt.get(page);
    if (at === undefined) return;
    joinedAt.delete(page);
    stats.participantSeconds += (Date.now() - at) / 1000;
  }

  test.beforeAll(async () => {
    if (!LIVE) return;
    // Up to nine steps of 30 s each: the hook's own limit is above their sum, so a slow step fails by its own name.
    test.setTimeout(300_000);
    if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
      throw new Error('p1688-calls: VITE_SUPABASE_URL is not the TEST server; refusing to run');
    }
    // The archive ceiling is counted in this module, and each repetition runs in a fresh worker: run once (cases never retry).
    if (test.info().repeatEachIndex > 0) throw new Error('p1688-calls: run once; --repeat-each would give each repetition its own archive ceiling');
    // Every id is registered the moment it exists, so a setup that dies halfway is still cleaned up.
    for (const label of ['A', 'B', 'C']) {
      const u = await within(30_000, `creating test user ${label}`, createTestUser({ name: `Call${label} ${RUN}` }));
      users.push(u);
      stats.usersCreated += 1;
    }
    const org = await within(30_000, 'creating the organisation', createTestOrganization({ name: `Call page org ${RUN}` }));
    orgId = org.id;
    stats.orgsCreated += 1;
    for (const u of users) {
      await within(30_000, 'creating a membership', createTestMembership(orgId, u.user.id));
      stats.membershipsCreated += 1;
    }
    // The organisation's group chat: use the one that exists, or make it.
    const existing = await within(30_000, 'looking up the group chat', Promise.resolve(supabaseAdmin.from('chat_conversations').select('id').eq('org_id', orgId).eq('kind', 'group').maybeSingle()));
    if (existing.error) throw new Error(`group chat lookup: ${existing.error.message}`);
    if (existing.data) conv = existing.data.id;
    else {
      const made = await within(30_000, 'making the group chat', Promise.resolve(supabaseAdmin.from('chat_conversations').insert({ kind: 'group', org_id: orgId }).select('id').single()));
      if (made.error || !made.data) throw new Error(`group chat insert: ${made.error?.message}`);
      conv = made.data.id;
    }
    await within(30_000, 'turning calls on for the chat', setSwitch(true));
    fs.mkdirSync(SHOTS, { recursive: true });
  });

  test.beforeEach(() => {
    refusedBefore = archive.refused;
    archiveBefore = { ...archive };
    consoleErrors = [];
    closing = false;
    expectedLines.clear();
  });

  test.afterEach(async () => {
    // After-each hooks get a time slot of their own as long as the case's limit (Playwright 1.64). Winding down five
    // pages wind down together: up to 5 + 95 s waiting for the bar to offer End or Stop, 95 s more once one is clicked
    // (the app's End grace), one last pass of up to 25 s, and 5 + 2 + 15 s leaving the call, then 30 s of closing and the
    // room clean-up; 300 s more keeps a slow case's teardown inside the hook's own limit.
    test.setTimeout(test.info().timeout + 300_000);
    // Wind down first, so a failed case cannot leave a transcript or a call running and errors raised while
    // leaving are caught: end the transcript, leave the call and wait for idle, close the browsers, THEN read errors.
    const windDown: string[] = []; // every failure while winding down: closing the context still follows
    await Promise.all(pages.map(async (p) => {
      try {
        const capBar = p.getByTestId('room-capture-bar');
        if (await within(5_000, 'checking for a running transcript', capBar.isVisible())) {
          // Online the bar ends with End; offline with Stop, and the bar can switch between them at any moment. Until the
          // bar is gone (one END_WAIT_MS deadline), each pass clicks whichever of the two is there and enabled, until one
          // click lands; after that the loop only waits (a second end, from the other form of the bar, is never sent). A
          // disabled one is already saving the last audio. Nothing here can skip the final check that the bar is gone.
          let clicked = false;
          let until = Date.now() + END_WAIT_MS;
          // A click starts no later than 93 s in and gets 2 s, so recording stops within 5 + 95 s of teardown starting
          // (the spec's cost ceiling counts on that).
          const clickBy = until - 2_000;
          while (Date.now() < until && await within(5_000, 'checking the transcript bar', capBar.count()) > 0) {
            await within(15_000, 'one pass over End and Stop', (async () => { for (const id of ['room-capture-bar-end', 'room-capture-bar-stop']) {
              if (clicked) break;
              const btn = p.getByTestId(id);
              // A control that vanishes mid-check (the bar switched form) reads as not there and the other is tried.
              const ready = await btn.isVisible().catch(() => false) && await btn.isEnabled({ timeout: 1_000 }).catch(() => false);
              if (ready && Date.now() < clickBy) {
                // The End this click starts gets the app's whole grace, however long the bar took to offer it.
                await btn.click({ timeout: 2_000 }).then(() => { clicked = true; until = Math.max(until, Date.now() + END_WAIT_MS); }, () => undefined);
              }
            } })());
            await p.waitForTimeout(1_000);
          }
          await expect(capBar).toHaveCount(0, { timeout: 1_000 });
        }
      } catch (e) { windDown.push(clean(`ending a transcript: ${(e as Error).message.split('\n')[0]}`)); }
      try {
        const leave = p.getByTestId('call-leave');
        if (await within(5_000, 'checking for a joined call', leave.isVisible())) {
          await leave.click({ timeout: 2_000 });
          await expect(p.getByTestId('call-status')).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });
        }
      } catch (e) { windDown.push(clean(`leaving the call: ${(e as Error).message.split('\n')[0]}`)); }
      endPerson(p);
    }));
    // Every refusal's reason is read (each within 5 s) while its page is still open, before the pages close.
    // A refusal answered while an earlier one is read adds its own check, so the drain repeats until nothing is left.
    while (pendingChecks.length > 0) await Promise.allSettled(pendingChecks.splice(0));
    closing = true;
    await Promise.all(contexts.splice(0).map((c) => within(30_000, 'closing a browser context', c.close()).catch((e: Error) => { windDown.push(clean(e.message)); })));
    pages.length = 0;
    // A case that failed before its own End can leave its capture room open, and the next capture case would then be
    // seated in it. Ending a room is what End does; the count is printed so an open room after a passing case shows.
    if (conv) {
      const left = await endOpenRooms('after the case').catch((e: Error) => { windDown.push(clean(e.message)); return 0; });
      if (left > 0) console.log(`P1688 open capture rooms ended after the case: ${left}`);
    }
    // Any console or page error in any case fails that case (messages are already sanitised); both lists in one check,
    // so neither hides the other. A refusal answered while the pages closed is read here too.
    while (pendingChecks.length > 0) await Promise.allSettled(pendingChecks.splice(0));
    if (archive.refused > refusedBefore) windDown.push(`archive requests over the run's ceiling (${JSON.stringify(ARCHIVE_CEILING)}) were refused: ${archive.refused - refusedBefore}`);
    expect({ consoleErrors, windDown }, 'console or page errors during the case, and failures winding it down').toEqual({ consoleErrors: [], windDown: [] });
  });

  test.afterAll(async () => {
    if (!LIVE) return;
    if (test.info().repeatEachIndex > 0) { // a refused repeat set nothing up: no cleanup and no TRAFFIC line, only its tone file
      if (TONE) fs.rmSync(path.dirname(TONE), { recursive: true, force: true });
      return;
    }
    // Ten steps of up to 30 s each, every one attempted: the hook's own limit is above their sum.
    test.setTimeout(330_000);
    const failures: string[] = [];
    const step = async (name: string, fn: () => PromiseLike<{ error: { message: string } | null } | undefined>) => {
      try {
        const r = await within(30_000, `cleanup step ${name}`, Promise.resolve(fn()));
        if (r && r.error) failures.push(name);
      } catch {
        failures.push(name);
      }
    };
    // Order: switch off, transcript rooms, chats, organisation (its memberships go with it), users. Every step is attempted.
    if (conv) await step('switch off', () => setSwitch(false).then(() => ({ error: null })));
    // The rooms' clean-pass jobs, read before deleting the rooms deletes them: how many the run queued, and in what state
    // (a snapshot only: a job is due once its room's last audio is saved, so most can run during the run; one not yet
    // claimed here never runs, and one being worked on spends its tokens and then fails to post).
    let cleanJobs: Record<string, number> = {};
    if (conv) {
      await step('read clean jobs', async () => {
        const { data, error } = await supabaseAdmin.from('transcribe_round_clean_jobs').select('status').eq('conversation_id', conv);
        if (error) return { error };
        cleanJobs = {};
        for (const j of (data ?? []) as Array<{ status: string }>) cleanJobs[j.status] = (cleanJobs[j.status] ?? 0) + 1;
      });
    }
    if (conv) await step('transcribe rooms', () => supabaseAdmin.from('transcribe_rooms').delete().eq('conversation_id', conv));
    if (conv) await step('group chat', () => supabaseAdmin.from('chat_conversations').delete().eq('id', conv));
    if (orgId) await step('org chats', () => supabaseAdmin.from('chat_conversations').delete().eq('org_id', orgId));
    if (orgId) await step('org', () => supabaseAdmin.from('organization').delete().eq('id', orgId));
    for (const [i, u] of users.entries()) {
      await step(`user ${i + 1}`, async () => {
        await deleteTestUser(u.user.id);
        stats.usersDeleted += 1;
      });
    }
    if (conv) {
      await step('read back chat', async () => {
        const { data, error } = await supabaseAdmin.from('chat_conversations').select('id, calls_enabled').eq('id', conv).maybeSingle();
        if (error) return { error };
        if (data && data.calls_enabled !== false) return { error: { message: 'switch still on' } };
      });
    }
    console.log(`P1688 TRAFFIC ${JSON.stringify({ ...stats, archive, cleanJobs, participantMinutes: Math.round((stats.participantSeconds / 60) * 100) / 100 })}`);
    if (TONE) fs.rmSync(path.dirname(TONE), { recursive: true, force: true });
    if (failures.length) throw new Error(`p1688-calls cleanup failed at: ${failures.join(', ')}`);
  });

  /** Error and request listeners for one page of the run. */
  function watch(page: Page) {
    pages.push(page);
    page.on('console', (m) => {
      // A slice the app drops because its upload queue is full never becomes a request, so no answer check can see it:
      // the app's own warning (room-capture-context.tsx onDrop) is the only signal, and it fails the case.
      // A hard stop (a refused slice ending the capture on the page) is counted for the traffic line: one that lands
      // during End's save hides the bar before the save ends (known limit 12).
      if (m.type() === 'warning' && m.text().startsWith('[room-capture] hard stop')) stats.hardStops += 1;
      if (m.type() === 'warning' && /\[room-capture\] slice \d+ dropped/.test(m.text())) {
        consoleErrors.push(clean(m.text()));
        return;
      }
      if (m.type() !== 'error') return;
      if (expectedLines.get(page)?.(m)) return;
      // Chromium logs every slice refused with 410 as a failed resource. Each such refusal is judged by the response
      // listener below, in every case, so the line itself is not counted twice.
      if (/status of 410/.test(m.text()) && m.location().url.includes('/functions/v1/transcribe-slice')) return;
      consoleErrors.push(clean(m.text()));
    });
    page.on('pageerror', (e) => { consoleErrors.push(`pageerror: ${clean(e.message)}`); });
    page.on('request', (r) => {
      const u = r.url();
      if (u.includes('/functions/v1/call-pass')) stats.passRequests += 1;
      if (u.includes('/auth/v1/token')) stats.tokenRequests += 1;
      if (r.method() === 'POST' && u.includes('/rest/v1/rpc/end_transcribe_room_capture')) {
        // An unreadable body leaves the room un-ended here, so a later refusal fails loudly rather than passing.
        try { const room = (r.postDataJSON() as { p_room_id?: unknown } | null)?.p_room_id; if (typeof room === 'string') roomEnds.add(room); } catch { /* see above */ }
      }
    });
    // Every slice refused with 410, in every case: allowed only for a room whose End request this run has already seen
    // leave (a slice that raced the End, sent before or after the click and answered after the server recorded it) and
    // only for the server's ended reasons. Ordered by the page's own events, never by comparing clocks.
    page.on('response', (res) => {
      if (res.status() !== 410 || !res.url().includes('/functions/v1/transcribe-slice')) return;
      let room: unknown;
      try { room = (res.request().postDataJSON() as { roomId?: unknown } | null)?.roomId; } catch { /* read as unknown */ }
      if (typeof room !== 'string' || !roomEnds.has(room)) {
        consoleErrors.push(clean(`a slice of room ${String(room)} was refused with 410 before that room's End was sent`));
        return;
      }
      // The errors list is captured now: a verdict that settles late still belongs to this case, never the next.
      const errors = consoleErrors;
      // The body is read, then parsed, in separate steps: a body that will not parse, or a read that times out, always
      // fails the case. Only a read Playwright reports as cut off by its page or context closing, during teardown, is
      // excused.
      pendingChecks.push(within(5_000, 'reading a refused slice answer', res.body()).then(
        (buf) => {
          let reason: unknown;
          try { reason = (JSON.parse(buf.toString('utf8')) as { error?: unknown } | null)?.error; } catch { reason = '(an answer that is not JSON)'; }
          if (typeof reason !== 'string' || !ENDED_REASONS.includes(reason)) {
            errors.push(clean(`a slice of room ${room} was refused with 410 for another reason: ${JSON.stringify(reason) ?? 'none'}`));
          }
        },
        (e: Error) => {
          if (closing && /has been closed/.test(e.message)) return;
          errors.push(clean(`a slice of room ${room} was refused with 410 and its answer could not be read: ${e.message.split('\n')[0]}`));
        },
      ));
    });
  }

  /**
   * `limits` (cases 11 and on): every action, read and page load on this page has a time limit that names the step.
   * `baseURL`: for a browser this file launches itself (the speaking stand-in), whose contexts get no config defaults.
   */
  /**
   * On a quick machine the cases reach P1805's 12 passes in 5 minutes, and the 13th is refused: wait, as a person must.
   * `room` passes stay free: a page waits before it opens, so no transcript records meanwhile; no case joins one person more than 4 times.
   */
  async function underPassLimit(userId: string, room: number) {
    const asked = passesAsked.get(userId) ?? [];
    const nth = asked[asked.length - (13 - room)];
    const wait = nth === undefined ? 0 : nth + 305_000 - Date.now();
    if (wait <= 0) return;
    console.log(`P1688 waiting ${Math.ceil(wait / 1000)} s: one person gets 12 call passes in 5 minutes (P1805)`);
    test.setTimeout(test.info().timeout + wait);
    await new Promise((r) => setTimeout(r, wait));
  }

  async function person(browser: Browser, user: TestUser, size = { width: 1280, height: 800 }, opts: { limits?: boolean; baseURL?: string } = {}): Promise<Page> {
    await underPassLimit(user.user.id, 4);
    const context = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: size, ...(opts.baseURL ? { baseURL: opts.baseURL } : {}) });
    contexts.push(context);
    await capArchiveTraffic(context, archive);
    await context.addInitScript(installProbe);
    const page = await context.newPage();
    if (opts.limits) {
      page.setDefaultTimeout(15_000);
      page.setDefaultNavigationTimeout(60_000);
    }
    watch(page);
    personOf.set(page, user.user.id);
    context.on('request', (r) => { // every tab of this person, case 13's second one included
      if (r.method() === 'POST' && r.url().includes('/functions/v1/call-pass')) passesAsked.set(user.user.id, [...(passesAsked.get(user.user.id) ?? []), Date.now()]);
    });
    if (opts.limits) await within(60_000, `signing in ${user.name}`, setTestSession(page, user.email));
    else await setTestSession(page, user.email);
    await page.goto('/tree/calls');
    try {
      await expect(page.getByTestId('call-chat-id')).toBeVisible({ timeout: 30_000 });
    } catch (e) {
      console.log(`DIAG body=${clean((await page.locator('body').innerText().catch(() => '?'))).slice(0, 200)} errors=${consoleErrors.slice(0, 3).join(' | ')}`);
      throw e;
    }
    return page;
  }

  async function join(page: Page, opts: { relay?: boolean } = {}) {
    await underPassLimit(personOf.get(page)!, 1);
    const input = page.getByTestId('call-chat-id');
    if (await input.isEnabled({ timeout: 5_000 })) await input.fill(conv); // locked (already filled) once a transcript runs from this page
    if (opts.relay) await page.getByTestId('call-relay').click();
    await page.getByTestId('call-join').click();
    await expect(page.getByTestId('call-status')).toHaveAttribute('data-status', 'in-call', { timeout: 40_000 });
    joinedAt.set(page, Date.now());
    stats.joins += 1;
  }

  async function leaveCall(page: Page) {
    await page.getByTestId('call-leave').click();
    await expect(page.getByTestId('call-status')).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });
    endPerson(page);
  }

  // A remote tile carries no data-local at all since P1725 (call-tile.tsx sets it only on your own tile), so it is matched
  // as "not local", never as data-local="false".
  const remoteTiles = (p: Page) => p.locator('[data-testid="call-tile"]:not([data-local="true"])');
  /** With two people in the call, the one tile on `p` that is not its own. */
  const tileOfAOn = (p: Page) => remoteTiles(p).first();
  const remoteSpeaking = (p: Page) => p.locator('[data-testid="call-tile"]:not([data-local="true"])[data-speaking="true"]');

  /** True when a real inbound audio stream on this page has carried sound (the browser's own statistics). */
  const hasInboundAudioEnergy = (p: Page) => within(15_000, 'reading inbound audio statistics', p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue; // a closed connection's last report is not sound arriving now
      const report = await pc.getStats();
      for (const r of report.values()) {
        const s = r as { type: string; kind?: string; totalAudioEnergy?: number; audioLevel?: number };
        if (s.type === 'inbound-rtp' && s.kind === 'audio' && ((s.totalAudioEnergy ?? 0) > 0 || (s.audioLevel ?? 0) > 0)) return true;
      }
    }
    return false;
  }));

  /** Total audio energy received so far on this page's open connections (it only ever grows while sound arrives). */
  const inboundEnergy = (p: Page) => within(15_000, 'reading inbound audio energy', p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    let total = 0;
    let seen = false; // no inbound audio report at all is no evidence either: NaN, never 0
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      const report = await pc.getStats();
      for (const r of report.values()) {
        const s = r as { type: string; kind?: string; totalAudioEnergy?: number };
        // A report without an energy counter makes the total NaN, so every "grew" comparison on it fails, never passes.
        if (s.type === 'inbound-rtp' && s.kind === 'audio') seen = true;
        if (s.type === 'inbound-rtp' && s.kind === 'audio') total += typeof s.totalAudioEnergy === 'number' && Number.isFinite(s.totalAudioEnergy) ? s.totalAudioEnergy : Number.NaN;
      }
    }
    return seen ? total : Number.NaN;
  }));

  /** Inbound audio energy with the time Chromium gathered it (the inbound-rtp stats' own timestamp, ms), not when the runner got it. */
  const inboundEnergyAt = (p: Page) => within(15_000, 'reading inbound audio energy', p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    let energy = 0;
    let at = 0;
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      const report = await pc.getStats();
      for (const r of report.values()) {
        const s = r as { type: string; kind?: string; totalAudioEnergy?: number; timestamp: number };
        if (s.type === 'inbound-rtp' && s.kind === 'audio') {
          // A report without an energy counter makes the read NaN: a missing counter is not silence.
          energy += typeof s.totalAudioEnergy === 'number' && Number.isFinite(s.totalAudioEnergy) ? s.totalAudioEnergy : Number.NaN;
          at = Math.max(at, s.timestamp);
        }
      }
    }
    return { energy, at };
  }));

  /**
   * The first inbound energy read with a counter (a connection reports none until the remote audio is subscribed): read
   * every 500 ms for up to 15 s, then fail by name. A missing baseline is never taken as zero.
   */
  async function baselineEnergy(p: Page, label: string, read: () => Promise<number> = () => inboundEnergy(p)) {
    // One 15 s budget for the whole wait: no read starts after it. A read started before it may finish after it and
    // still count (it is real data; its own timeout bounds it).
    const until = Date.now() + 15_000;
    for (;;) {
      const e = await read().catch((err: unknown) => {
        throw new Error(`${label}: reading inbound audio energy at the start failed: ${(err as Error).message}`, { cause: err });
      });
      if (Number.isFinite(e)) return e;
      const left = until - Date.now();
      if (left > 0) await p.waitForTimeout(Math.min(500, left));
      if (Date.now() >= until) throw new Error(`${label}: no inbound audio statistics with an energy counter within 15 s`);
    }
  }

  /** Sound is arriving NOW: the energy read, a sustained wait, and a second read that must be larger (not just earlier sound). */
  async function expectStillHearing(p: Page, label: string, waitMs = 3_000) {
    const before = await baselineEnergy(p, label);
    await p.waitForTimeout(waitMs);
    const after = await inboundEnergy(p).catch((e: unknown) => {
      throw new Error(`${label}: reading inbound audio energy at the end failed: ${(e as Error).message}`, { cause: e });
    });
    expect(after, `${label}: inbound audio energy grew over ${waitMs} ms (${before} to ${after})`).toBeGreaterThan(before);
  }

  /** One measured window: inbound audio energy and its length by the stats clock, both ends with inbound audio stats. */
  function windowOf(from: { energy: number; at: number }, to: { energy: number; at: number }, label: string) {
    expect(from.at > 0 && to.at > 0, `${label}: inbound audio stats exist at both ends of the window`).toBe(true);
    expect(Number.isFinite(from.energy) && Number.isFinite(to.energy), `${label}: both ends carry an energy counter`).toBe(true);
    return { energy: to.energy - from.energy, ms: to.at - from.at };
  }

  /**
   * Inbound audio energy per millisecond over about `waitMs`, timed by the stats clock (when the browser gathered each
   * read, not when the runner got it). The window must last 9/10 of `waitMs` to `waitMs` + 1.5 s (a slow read would
   * otherwise stretch it and average a short leak away), and energy must not go
   * backwards (a connection closed mid-measurement is not silence).
   */
  async function energyRate(p: Page, waitMs: number, label: string, waitForStats = true) {
    // The start needs inbound audio stats with a counter. Right after joining they may not exist yet, so an unmuted
    // window reads every 500 ms for up to 15 s (no read starts after that). A muted window does not wait
    // (`waitForStats` false): stats came back late could start it on leaked sound, so a missing start fails at once.
    const until = Date.now() + 15_000;
    const ok = (s: { energy: number; at: number }) => s.at > 0 && Number.isFinite(s.energy);
    // A read that fails names this window and which end it was reading.
    const read = (end: string) => inboundEnergyAt(p).catch((e: unknown) => {
      throw new Error(`${label}: reading inbound audio energy at the ${end} failed: ${(e as Error).message}`, { cause: e });
    });
    const asked = Date.now();
    let from = await read('start');
    while (waitForStats && !ok(from)) {
      await p.waitForTimeout(Math.min(500, Math.max(0, until - Date.now())));
      if (Date.now() >= until) break;
      from = await read('start');
    }
    // Fail now by name, not after a window that cannot count.
    expect(ok(from), `${label}: no inbound audio statistics with an energy counter ${waitForStats ? 'within 15 s' : 'at the start'}`).toBe(true);
    // A muted window starts where it was asked to: a start gathered late could already hold a leak that the window misses.
    if (!waitForStats) expect(from.at - asked, `${label}: the start was gathered ${from.at - asked} ms after it was asked (at most 500)`).toBeLessThanOrEqual(500);
    await p.waitForTimeout(waitMs);
    const to = await read('end');
    const w = windowOf(from, to, label);
    expect(w.ms >= waitMs * 0.9 && w.ms <= waitMs + 1_500, `${label}: the window lasted ${w.ms} ms by the stats clock`).toBe(true);
    expect(w.energy, `${label}: inbound audio energy must not go backwards (a connection closed mid-measurement)`).toBeGreaterThanOrEqual(0);
    // A muted window's rate is taken over the time from when its start was asked, never longer: a start gathered
    // earlier would add quiet time and dilute a leak (its energy still counts, which can only raise the rate).
    const ms = waitForStats ? w.ms : Math.min(w.ms, to.at - asked);
    expect(ms, `${label}: the window has a positive length`).toBeGreaterThan(0);
    return w.energy / ms;
  }

  /** The tile is there and not marked muted. The app leaves the mark off a person who is not muted (since P1725), so there is no 'false' to wait for. */
  async function expectNotMuted(tile: Locator, timeout = 15_000) {
    await expect(tile).toBeVisible({ timeout });
    await expect(tile).not.toHaveAttribute('data-muted', 'true', { timeout });
  }

  /**
   * A still muted on B, A's button still offering Unmute, and both still in the call, read ONCE right after a muted
   * window's last stats read: one DOM snapshot per page, with no waiting for an element (Playwright's locator reads
   * would wait for a missing one to come back), so a state that had changed and then recovered cannot pass.
   */
  async function mutedStateNow(a: Page, b: Page, label: string) {
    const [onB, onA] = await within(5_000, `${label}: reading the call state`, Promise.all([
      b.evaluate(() => {
        // Exactly one remote tile in a two-person call: a leftover second tile must not stand in for A's.
        const remote = document.querySelectorAll('[data-testid="call-tile"]:not([data-local="true"])');
        return {
          remoteTiles: remote.length,
          muted: remote.length === 1 ? remote[0].getAttribute('data-muted') : null,
          status: document.querySelector('[data-testid="call-status"]')?.getAttribute('data-status') ?? null,
        };
      }),
      a.evaluate(() => ({
        status: document.querySelector('[data-testid="call-status"]')?.getAttribute('data-status') ?? null,
        button: document.querySelector('[data-testid="call-mute"]')?.textContent ?? null,
      })),
    ]));
    return { remoteTiles: onB.remoteTiles, muted: onB.muted, bStatus: onB.status, aStatus: onA.status,
      unmuteOffered: (onA.button ?? '').includes('Unmute microphone') };
  }
  /** The end state both muted checks require; each asserts it together with its leak result in one expect. */
  const MUTED_NOW = { remoteTiles: 1, muted: 'true', bStatus: 'in-call', aStatus: 'in-call', unmuteOffered: true };

  /** The local candidate type of each connection's selected pair ('relay', 'srflx', 'host' ...). */
  const selectedLocalCandidateTypes = (p: Page) => within(15_000, 'reading the selected candidate pairs', p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    const out: string[] = [];
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue; // only connections in use: a closed one's old pair proves nothing
      const report = await pc.getStats();
      const all = [...report.values()] as Array<Record<string, unknown>>;
      const transport = all.find((r) => r.type === 'transport' && r.selectedCandidatePairId);
      const pair = transport
        ? (report.get(transport.selectedCandidatePairId as string) as Record<string, unknown> | undefined)
        : all.find((r) => r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated);
      if (!pair) continue;
      const local = report.get(pair.localCandidateId as string) as { candidateType?: string } | undefined;
      if (local?.candidateType) out.push(local.candidateType);
    }
    return out;
  }));

  /** Tracks this page was handed that are still live, by kind. */
  const liveTracks = (p: Page, kind?: 'audio' | 'video') => within(10_000, `counting live ${kind ?? 'media'} tracks`, p.evaluate((k) => {
    const { tracks } = (window as unknown as { __p1688: Probe }).__p1688;
    return tracks.filter((t) => t.readyState === 'live' && (!k || t.kind === k)).length;
  }, kind));
  /** Limits in `turnCameraOn`: each step on the button, the snapshot read after a failure, and the track count. */
  const CAMERA_STEP_MS = 15_000;
  const CAMERA_SNAPSHOT_MS = 5_000;
  const TRACK_COUNT_MS = 10_000;
  const recordedTracks = (p: Page, kind: 'audio' | 'video') => within(TRACK_COUNT_MS, `counting ${kind} tracks so far`, p.evaluate((k) => (window as unknown as { __p1688: Probe }).__p1688.tracks.filter((t) => t.kind === k).length, kind));

  /**
   * Turn `who`'s camera on and require the button to say it is on. Each step has a limit and is named in the failure
   * with that limit, Playwright's own message and one snapshot of the page, read after the failure (within
   * `CAMERA_SNAPSHOT_MS`) in a single evaluation so every field is from the same moment: the button's text and whether
   * it is still busy (`disabled` is bound to `cameraPending`, `CallProofPage.tsx`: opening or publishing the camera has
   * not finished), every alert on the page (`use-call.ts` toggleCamera shows one alert for opening the camera failed, it
   * gave no video, or publishing it failed), the video tracks the page was handed from the count before the click to
   * the snapshot and how many are live (none handed: the browser never gave a camera; handed but none live: it was
   * released; a track handed after the limit and before the snapshot counts too), the live tracks from earlier camera
   * sessions, and the call status (a call that left or rejoined ends the attempt with no alert; null means no status
   * element). A failure before the count reports the counts as not taken. Case 11 failed once in four runs on
   * 2026-11-20 with none of this recorded.
   */
  async function turnCameraOn(page: Page, who: string) {
    const button = page.getByTestId('call-camera');
    let handedBefore: number | null = null;
    let step = 'checking the camera is off first';
    let limitMs = CAMERA_STEP_MS;
    try {
      await expect(button).toContainText('Turn camera on', { timeout: limitMs });
      step = 'counting the video tracks before the click';
      limitMs = TRACK_COUNT_MS;
      handedBefore = await recordedTracks(page, 'video');
      step = 'clicking the camera button';
      limitMs = CAMERA_STEP_MS;
      await button.click({ timeout: limitMs });
      step = 'waiting for the button to say the camera is on';
      await expect(button).toContainText('Turn camera off', { timeout: limitMs });
    } catch (e) {
      let seen: unknown;
      try {
        seen = await within(CAMERA_SNAPSHOT_MS, 'reading the camera state', page.evaluate((before) => {
          const probe = (window as unknown as { __p1688?: Probe }).__p1688;
          const video = probe ? probe.tracks.filter((t) => t.kind === 'video') : [];
          const el = document.querySelector<HTMLButtonElement>('[data-testid="call-camera"]');
          const counts = before === null || !probe ? { videoTracks: 'not counted' } : {
            videoTracksHandedSinceCount: video.length - before,
            videoTracksLiveSinceCount: video.slice(before).filter((t) => t.readyState === 'live').length,
            videoTracksLiveFromEarlier: video.slice(0, before).filter((t) => t.readyState === 'live').length,
          };
          return {
            probe: Boolean(probe),
            button: el ? { text: el.textContent, busy: el.disabled } : null,
            alertsOnPage: [...document.querySelectorAll('[role="alert"]')].map((n) => n.textContent),
            ...counts,
            callStatus: document.querySelector('[data-testid="call-status"]')?.getAttribute('data-status') ?? null,
          };
        }, handedBefore));
      } catch (err) {
        seen = `not read: ${(err as Error).message}`;
      }
      // eslint-disable-next-line no-control-regex
      const said = String((e as Error)?.message ?? e).replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter(Boolean).slice(0, 12).join(' / ');
      throw new Error(`${who}'s camera did not come on (${step}, limit ${limitMs / 1000} s): ${said}; ${who}'s page, read after the failure, showed ${JSON.stringify(seen)}`, { cause: e });
    }
  }

  /** The speaking mark AND real sound arriving (inbound audio statistics) AND a playing remote audio element. */
  async function expectHearsRemote(p: Page) {
    await expect(remoteSpeaking(p).first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => hasInboundAudioEnergy(p), { timeout: 15_000, message: 'inbound audio energy above zero' }).toBe(true);
    await expect.poll(() => within(10_000, 'counting playing audio elements', p.evaluate(() => [...document.querySelectorAll('audio')].filter((a) => !a.paused).length)), { timeout: 15_000 }).toBeGreaterThan(0);
  }

  // ---- bounded reads for cases 11 and on (decisions.md 2026-11-19 [process]: every step has a time limit) ---------
  // inboundEnergy, liveTracks and recordedTracks carry their own limits; these name whose page was read (energy reads are
  // named by their label in baselineEnergy and hearingNow).
  const liveNow = (p: Page, who: string, kind?: 'audio' | 'video') => liveTracks(p, kind).catch((e: Error) => { throw new Error(`${who}: ${e.message}`); });
  const recordedNow = (p: Page, who: string, kind: 'audio' | 'video') => recordedTracks(p, kind).catch((e: Error) => { throw new Error(`${who}: ${e.message}`); });

  /** Sound is arriving at `p` now: two bounded reads `waitMs` apart, the second larger. */
  async function hearingNow(p: Page, who: string, label: string, waitMs = 3_000) {
    const before = await baselineEnergy(p, `${label} (${who})`);
    await p.waitForTimeout(waitMs);
    const after = await inboundEnergy(p).catch((e: unknown) => {
      throw new Error(`${label}: reading ${who}'s inbound audio energy at the end failed: ${(e as Error).message}`, { cause: e });
    });
    expect(after, `${label}: ${who}'s inbound audio energy grew over ${waitMs} ms (${before} to ${after})`).toBeGreaterThan(before);
  }

  /** How many capture taps the page has made; a capture that restarts makes a new one. */
  /** Every delivery of the page's capture tap number `index` (0 = the first made), loud or not. */
  function deliveriesOf(p: Page, index: number) {
    return within(5_000, 'counting one capture tap\'s audio', p.evaluate((i) => (window as unknown as { __p1688: { tapDeliveries: number[] } }).__p1688.tapDeliveries[i] ?? -1, index));
  }

  /** Slice timers (the recorder's 13 s beat) the page has started: a capture that restarts starts a new one. */
  function timersMade(p: Page) {
    return within(5_000, 'counting slice timers', p.evaluate(() => (window as unknown as { __p1688: { sliceTimers: unknown[] } }).__p1688.sliceTimers.length));
  }

  /** Ticks of the page's slice timer number `index` (0 = the first started). */
  function ticksMade(p: Page, index: number) {
    return within(5_000, 'counting one slice timer\'s ticks', p.evaluate((i) => (window as unknown as { __p1688: { sliceTimers: Array<{ ticks: number[] }> } }).__p1688.sliceTimers[i]?.ticks.length ?? -1, index));
  }

  /** Whether the page's slice timer number `index` has been cleared. */
  function timerCleared(p: Page, index: number) {
    return within(5_000, 'reading whether a slice timer was cleared', p.evaluate((i) => (window as unknown as { __p1688: { sliceTimers: Array<{ clearedAt?: number }> } }).__p1688.sliceTimers[i]?.clearedAt !== undefined, index));
  }

  /** One read of slice timer number `index`: its tick count and whether it has been cleared. */
  function timerNow(p: Page, index: number) {
    return within(5_000, 'reading one slice timer', p.evaluate((i) => {
      const t = (window as unknown as { __p1688: Probe }).__p1688.sliceTimers[i];
      return { ticks: t ? t.ticks.length : -1, cleared: t ? t.clearedAt !== undefined : true };
    }, index));
  }

  /**
   * Slice timer number `index` ticks again within 20 s (it fires every 13 s) and, in that same read, is still set:
   * capture still records. A timer that ticked and was then cleared fails.
   */
  async function stillTicking(p: Page, index: number, label: string) {
    const from = await timerNow(p, index);
    expect(from.cleared, `${label}: the recorder's slice timer is still set`).toBe(false);
    await expect.poll(async () => {
      const now = await timerNow(p, index);
      return now.ticks > from.ticks && !now.cleared;
    }, { timeout: 20_000, intervals: [1_000], message: `${label}: the recorder's slice timer ticks again and is still set` }).toBe(true);
  }

  /**
   * Clicks End on `bar`, waits for the bar to go, and requires End to have cleared slice timer number `index`: cleared
   * after the click was stamped on the page clock, so a timer already cleared before End fails.
   */
  async function endAndCheckCleared(p: Page, bar: Locator, index: number) {
    // The click's own moment, on the page clock, and whether the timer was still set at it: a capture-phase listener on
    // the document runs before the app's handler, so a timer cleared before the click (even in the same millisecond) fails.
    await within(5_000, 'watching for the End click', p.evaluate((i) => {
      const w = window as unknown as { __endClickedAt?: number; __endTimerSetAtClick?: boolean; __p1688: Probe };
      w.__endClickedAt = undefined;
      w.__endTimerSetAtClick = undefined;
      const done = new AbortController(); // removed once it has stamped
      document.addEventListener('click', (e) => {
        if (!(e.target as Element | null)?.closest?.('[data-testid="room-capture-bar-end"]')) return;
        const timer = w.__p1688.sliceTimers[i];
        w.__endTimerSetAtClick = timer !== undefined && timer.clearedAt === undefined;
        w.__endClickedAt = Date.now();
        done.abort();
      }, { capture: true, signal: done.signal });
    }, index));
    await bar.getByTestId('room-capture-bar-end').click({ timeout: 15_000 });
    await expect(bar).toHaveCount(0, { timeout: END_WAIT_MS });
    const { clickFrom, setAtClick, clearedAt } = await within(5_000, 'reading when End was clicked and the slice timer cleared', p.evaluate((i) => {
      const w = window as unknown as { __endClickedAt?: number; __endTimerSetAtClick?: boolean; __p1688: Probe };
      return { clickFrom: w.__endClickedAt ?? Number.POSITIVE_INFINITY, setAtClick: w.__endTimerSetAtClick === true, clearedAt: w.__p1688.sliceTimers[i]?.clearedAt ?? -1 };
    }, index));
    expect(setAtClick, "the recorder's slice timer was still set when End was clicked").toBe(true);
    expect(clearedAt >= clickFrom, `End cleared the recorder's slice timer (cleared ${clearedAt < 0 ? 'never' : `${clearedAt - clickFrom} ms after the click`})`).toBe(true);
  }

  function tapsMade(p: Page) {
    return within(5_000, 'counting capture taps', p.evaluate(() => (window as unknown as { __p1688: { tapNodes: number } }).__p1688.tapNodes));
  }

  /** Over at least 3 s (6 or more reads, 0.5 s apart) the capture level meter keeps redrawing, and at least 3 of those reads, the last included, show a level above 0 with loud audio delivered since the read before; within 20 s. */
  async function meterMoves(p: Page, label: string) {
    // What each sample reads, in one evaluation on the page: the meter's level, how many times it has drawn, how many
    // loud audio deliveries the capture tap has made (the init script's count), and the page's own clock.
    // - Drawing: a page whose drawing stopped (a pending animation frame in a tab that is not drawing) keeps its last
    //   level in the page. Every draw writes data-level, an unchanged value included, so an observer on the meter
    //   element being read (and no other) counts draws,
    //   and every sample of the streak needs more draws than the one before (one every 250 ms at least). The counts
    //   (draws and loud deliveries) read just before the first sample, with its page clock, open the first streak, so
    //   the first sample can already be credited; after that, deliveries count only between two reads of one streak.
    // - Level and live audio together: the meter fades by x0.6 on every animation frame, so it shows 0 within about
    //   0.1 s of a pause in the speech while the microphone is still live, and its 250 ms timer keeps it drawing after
    //   the audio stops. So a sample at 0 does not end the streak, and a sample is credited only when it shows a level
    //   above 0 and the capture tap delivered loud audio since the sample before. At least 3 samples of the streak, the
    //   passing one included, need that credit. A stopped microphone delivers nothing and a meter that lost its levels
    //   shows 0, so neither can pass; a pause in speech only delays the pass (a steady tone earns it at every sample).
    // - Gaps: a read can take up to 5 s, so the streak restarts when two samples were taken more than 2 s apart, or the
    //   page clock went back; an unread sample, a missing draw or a new capture tap starts it again too. It needs at
    //   least 6 samples. Whether a capture restarted at all is each case's own check (tapsMade, ticksOf).
    // One reader on the page, kept on window so every sample uses it: it watches only the meter element it reads, and
    // when that element is replaced (a re-mount) it moves the watch to the new one and counts a new meter.
    const read = () => p.evaluate(() => {
      type Meter = { level: number; draws: number; meter: number; taps: number; nodes: number; at: number };
      const w = window as unknown as {
        __p1688ReadMeter?: () => Meter; __p1688MeterEl?: Element | null; __p1688MeterNo?: number; __p1688Draws?: number;
        __p1688DrawWatch?: MutationObserver; __p1688?: { loudTaps: number; tapNodes: number };
      };
      w.__p1688ReadMeter ??= () => {
        const el = document.querySelector('[data-testid="capture-level-meter"]');
        if (el !== w.__p1688MeterEl) {
          w.__p1688DrawWatch?.disconnect();
          w.__p1688MeterEl = el;
          w.__p1688MeterNo = (w.__p1688MeterNo ?? 0) + 1;
          w.__p1688Draws = 0;
          if (el) {
            w.__p1688DrawWatch = new MutationObserver((records) => { w.__p1688Draws = (w.__p1688Draws ?? 0) + records.length; });
            w.__p1688DrawWatch.observe(el, { attributes: true, attributeFilter: ['data-level'] });
          }
        }
        return {
          // A missing or empty data-level is unread (Number(null) and Number('') would read as 0).
          level: el && /^\d+$/.test(el.getAttribute('data-level') ?? '') ? Number(el.getAttribute('data-level')) : Number.NaN, draws: w.__p1688Draws ?? 0, meter: w.__p1688MeterNo ?? 0,
          taps: w.__p1688?.loudTaps ?? -1, nodes: w.__p1688?.tapNodes ?? -1, at: performance.now(),
        };
      };
      return w.__p1688ReadMeter();
    });
    const baseline = await within(5_000, 'counting meter draws', read());
    let lastDraws = baseline.draws;
    let lastMeter = baseline.meter;
    const sample = () => within(5_000, 'reading the capture level meter', read());
    let lastTaps = baseline.taps;
    let lastNodes = baseline.nodes;
    // The baseline read opens the first streak, so the first sample's deliveries (since the baseline) can already count.
    let streakFrom = baseline.taps >= 0 && Number.isFinite(baseline.level) ? baseline.at : -1; // an unread meter starts no streak
    let lastAt = baseline.at;
    let reads = 0;
    let lit = 0;
    await expect.poll(async () => {
      const { level, draws, meter, taps, nodes, at } = await sample().catch(() => ({ level: Number.NaN, draws: -1, meter: -1, taps: -1, nodes: -1, at: -1 }));
      // An unread sample ends the streak but keeps the last read baselines, so the next sample can start a new one.
      if (at < 0) { streakFrom = -1; reads = 0; lit = 0; return false; }
      const gap = lastAt >= 0 && (at - lastAt > 2_000 || at < lastAt);
      const drawn = lastDraws >= 0 && draws > lastDraws;
      const fresh = lastTaps >= 0 && taps > lastTaps;
      // A new capture tap since the sample before (a capture restarted mid-check) starts the streak again: its loud
      // deliveries are counted across every tap, so credit is only taken within one tap's life.
      // A replaced meter element does the same: its draws are counted from its own first read.
      const restarted = nodes !== lastNodes || meter !== lastMeter;
      lastNodes = nodes;
      lastMeter = meter;
      lastAt = at;
      lastDraws = draws;
      lastTaps = taps;
      if (!Number.isFinite(level) || taps < 0 || !drawn) { streakFrom = -1; reads = 0; lit = 0; return false; }
      // The first sample of a streak is its baseline for live audio: its delivery count spans the time before the
      // streak (a stall, an unread sample), so only the deliveries between two samples of the streak count.
      // A sample earns credit only when it shows a level above 0 AND loud audio arrived since the sample before, so a
      // meter drawing zeros beside a live microphone, or levels with no audio behind them, earns none.
      const starts = streakFrom < 0 || gap || restarted;
      if (starts) { streakFrom = at; reads = 0; lit = 0; }
      reads += 1;
      const credited = level > 0 && fresh && !starts;
      if (credited) lit += 1;
      return reads >= 6 && at - streakFrom >= 3_000 && lit >= 3 && credited;
    }, { timeout: 20_000, intervals: [500], message: `${label}: capture level meter redrawing for 3 s, with 3 or more reads above 0 fed by live audio` }).toBe(true);
  }

  /**
   * Signs this page out through the app's own client, as a sign-out elsewhere reaches it. Local scope still ends this
   * session on the server (supabase-js posts `/logout?scope=local`), so the user's cached test session is dropped and
   * the next case signs in again; reusing it was refused with 401 (case 15 after case 14, 2026-11-20).
   */
  async function signOutPage(p: Page, user: TestUser, who: string) {
    forgetTestSession(user.email);
    // The dev server serves the app's own client module at this URL, so this is the instance the page already uses.
    const refused = await within(15_000, `signing ${who} out`, p.evaluate(async (url) => {
      const mod = (await import(/* @vite-ignore */ url)) as { supabase: { auth: { signOut(o: { scope: 'local' }): Promise<{ error: { message: string } | null }> } } };
      const { error } = await mod.supabase.auth.signOut({ scope: 'local' });
      return error ? error.message : null;
    }, '/src/lib/supabase.ts'));
    if (refused !== null) throw new Error(`signing ${who} out: the auth client returned an error: ${refused}`);
  }

  /** Starts the transcript from this page for the chat and waits for the bar (the chat id is filled first when it is still editable). */
  async function startTranscript(p: Page) {
    const input = p.getByTestId('call-chat-id');
    if (await input.isEnabled({ timeout: 5_000 })) await input.fill(conv); // locked once a transcript runs from this page; a missing field fails in 5 s
    stats.transcriptsStarted += 1;
    await p.getByTestId('call-start-transcript').click();
    const bar = p.getByTestId('room-capture-bar');
    await expect(bar).toBeVisible({ timeout: 30_000 });
    return bar;
  }

  /** Ids of every capture room this chat has had so far. */
  async function roomIdsNow(): Promise<string[]> {
    const r = await within(15_000, 'listing the chat\'s capture rooms', Promise.resolve(supabaseAdmin.from('transcribe_rooms').select('id').eq('conversation_id', conv)));
    if (r.error) throw new Error(`listing capture rooms: ${r.error.message}`);
    return (r.data ?? []).map((x) => x.id as string);
  }

  /**
   * Ends every open capture room of the chat (TEST only, as the rest of this file). A start abandoned at sign-out can
   * leave its room open when its own release request goes out signed out; the next case would then be seated in it.
   */
  async function endOpenRooms(why: string) {
    const r = await within(15_000, `ending the chat's open capture rooms (${why})`, Promise.resolve(
      supabaseAdmin.from('transcribe_rooms').update({ ended_at: new Date().toISOString() }).eq('conversation_id', conv).is('ended_at', null).select('id'),
    ));
    if (r.error) throw new Error(`ending open capture rooms: ${r.error.message}`);
    return (r.data ?? []).length;
  }

  /** The one capture room this case opened: a room not in `prior` (the rooms listed before the case started capture). */
  async function thisCasesRoom(prior: string[]): Promise<string> {
    let fresh: string[] = [];
    await expect.poll(async () => {
      fresh = (await roomIdsNow()).filter((id) => !prior.includes(id));
      return fresh.length;
    }, { timeout: 30_000, message: 'exactly one new capture room for this case' }).toBe(1);
    return fresh[0];
  }

  /** The transcript rows of one capture room, oldest first. */
  async function rowsOf(roomId: string): Promise<Array<{ id: string; text: string }>> {
    const r = await within(15_000, 'reading the capture room\'s transcript rows', Promise.resolve(
      supabaseAdmin.from('transcribe_messages').select('id, text, created_at').eq('room_id', roomId).order('created_at'),
    ));
    if (r.error) throw new Error(`reading transcript rows: ${r.error.message}`);
    return (r.data ?? []).map((x) => ({ id: String(x.id), text: String(x.text ?? '') }));
  }

  /**
   * Distinct script words a text holds, as a share of the script's distinct words. The voice loops the script, so a
   * count that lets each heard word match once would be met by a few common words heard many times; a distinct word
   * ("presentation", "budget") is only found if that part of the script was really transcribed.
   */
  const SCRIPT_VOCAB = new Set(words(SCRIPT));
  function vocabShare(text: string): number {
    const heard = new Set(words(text));
    let n = 0;
    for (const w of SCRIPT_VOCAB) if (heard.has(w)) n += 1;
    return n / SCRIPT_VOCAB.size;
  }

  /** The display name the database holds for this person: what the pass carries, so what the others must see. */
  async function dbName(user: TestUser): Promise<string> {
    const r = await within(15_000, 'reading the display name', Promise.resolve(supabaseAdmin.from('profiles').select('name').eq('id', user.user.id).single()));
    if (r.error || !r.data?.name) throw new Error(`reading the display name: ${r.error?.message ?? 'empty'}`);
    return String(r.data.name);
  }

  test('1. smoke: /tree/calls loads signed in with no console errors', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    await expect(a.getByTestId('call-status')).toHaveAttribute('data-status', 'idle');
    await a.screenshot({ path: `${SHOTS}/idle-1280.png` });
  });

  test('2. A joins: in call, own tile, camera off, no video', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    await join(a);
    await expect(a.getByTestId('call-tile')).toHaveCount(1);
    await expect(a.locator('[data-testid="call-tile"][data-local="true"]')).toBeVisible();
    await expect(a.getByTestId('call-video')).toHaveCount(0);
    await expect(a.getByTestId('call-camera')).toContainText('Turn camera on');
    expect(await recordedTracks(a, 'video'), 'no camera was opened on join').toBe(0);
  });

  test('3. B joins: two tiles each, each really hears the other', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    await join(a);
    await join(b);
    await expect(a.getByTestId('call-tile')).toHaveCount(2, { timeout: 15_000 });
    await expect(b.getByTestId('call-tile')).toHaveCount(2, { timeout: 15_000 });
    await expectHearsRemote(b);
    await expectHearsRemote(a);
  });

  test('4. mute: A\'s mark leaves B and stays gone for 5 s; unmute brings it back', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    await join(a);
    await join(b);
    await expect(remoteSpeaking(b).first()).toBeVisible({ timeout: 15_000 });
    const loud = await energyRate(b, 3_000, 'case 4 unmuted');
    expect(loud, "B's inbound audio energy rate over 3 s while A is unmuted").toBeGreaterThan(0);
    await a.getByTestId('call-mute').click();
    await expect(remoteTiles(b).first()).toHaveAttribute('data-muted', 'true', { timeout: 15_000 });
    await expect(remoteSpeaking(b)).toHaveCount(0, { timeout: 15_000 });
    const until = Date.now() + 5_000;
    while (Date.now() < until) {
      expect(await remoteSpeaking(b).count()).toBe(0);
      await b.waitForTimeout(250);
    }
    await b.waitForTimeout(2_000); // buffered audio drains
    const quiet = await energyRate(b, 3_000, 'case 4 muted', false); // stats exist already: no waiting on a muted window
    // The quiet window counts only if A was still muted and both still in the call at its end. One assertion for both,
    // so an unread end state does not hide a measured leak (as in S1).
    const endState = await mutedStateNow(a, b, 'case 4, end of the muted window').catch((e: unknown) => `not read: ${(e as Error).message}`);
    expect({ endState, leakUnderCutoff: quiet < loud * LEAK_CUTOFF },
      `case 4: A still muted and both in the call at the end (read once, right after the last stats read), and B's inbound audio energy rate while A is muted under 5% of the unmuted rate, both by the stats clock (${(quiet / loud * 100).toFixed(2)}%)`)
      .toEqual({ endState: MUTED_NOW, leakUnderCutoff: true });
    await a.getByTestId('call-mute').click();
    await expectNotMuted(remoteTiles(b).first());
    await expect(remoteSpeaking(b).first()).toBeVisible({ timeout: 15_000 });
    await expectStillHearing(b, 'after unmute');
  });

  test('5. camera: B sees A\'s video; off releases the camera and B sees the avatar; Leave ends every track', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    await join(a);
    await join(b);
    await turnCameraOn(a, 'A');
    expect(await recordedTracks(a, 'video'), 'the camera was opened once').toBeGreaterThan(0);
    expect(await liveTracks(a, 'video'), 'camera live while on').toBeGreaterThan(0);
    const video = remoteTiles(b).first().getByTestId('call-video');
    await expect(video).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => within(10_000, 'reading the video width', video.evaluate((v: HTMLVideoElement) => v.videoWidth)), { timeout: 20_000 }).toBeGreaterThan(0);
    await a.getByTestId('call-camera').click();
    await expect(remoteTiles(b).first().getByTestId('call-video')).toHaveCount(0, { timeout: 15_000 });
    await expect(remoteTiles(b).first().getByTestId('person-avatar')).toBeVisible();
    await expect.poll(() => liveTracks(a, 'video'), { message: 'every video track ended after camera-off', timeout: 10_000 }).toBe(0);
    expect(await within(10_000, 'counting video elements', a.evaluate(() => document.querySelectorAll('video').length))).toBe(0);
    // Turn it on again, then Leave: nothing the call holds may stay live (no capture runs in this case).
    await turnCameraOn(a, 'A');
    await leaveCall(a);
    await expect.poll(() => liveTracks(a), { message: 'every recorded track ended after Leave', timeout: 10_000 }).toBe(0);
  });

  test('6. force relay: the selected pair is a relay on every connection, and they still really hear each other', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    await join(a, { relay: true });
    await join(b, { relay: true });
    await expectHearsRemote(a);
    await expectHearsRemote(b);
    for (const [name, p] of [['A', a], ['B', b]] as const) {
      const types = await selectedLocalCandidateTypes(p);
      console.log(`P1688 RELAY ${name} selected local candidate types: ${JSON.stringify(types)}`);
      expect(types.length, `${name} has a selected candidate pair`).toBeGreaterThan(0);
      expect(types.every((t) => t === 'relay'), `${name} candidate types ${JSON.stringify(types)} are all relay`).toBe(true);
    }
  });

  test('7. three people: three tiles on every page and everyone really hears someone', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    const c = await person(browser, userNamed(2));
    await join(a);
    await join(b);
    await join(c);
    for (const p of [a, b, c]) {
      await expect(p.getByTestId('call-tile')).toHaveCount(3, { timeout: 20_000 });
      await expectHearsRemote(p);
    }
  });

  test('8. capture first, then the call: after A leaves the call capture still records and its meter moves', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    await a.getByTestId('call-chat-id').fill(conv);
    stats.transcriptsStarted += 1;
    const tapsAtStart = await tapsMade(a);
    const timersAtStart = await timersMade(a);
    await a.getByTestId('call-start-transcript').click();
    const bar = a.getByTestId('room-capture-bar');
    await expect(bar).toBeVisible({ timeout: 30_000 });
    await meterMoves(a, 'before the call');
    const tapsBefore = await tapsMade(a);
    expect(tapsBefore, 'starting the capture made exactly one capture tap').toBe(tapsAtStart + 1);
    expect(await timersMade(a), 'starting the capture started one slice timer').toBe(timersAtStart + 1);
    await join(a);
    await join(b);
    await expectHearsRemote(b);
    await expectStillHearing(b, 'with capture running and A in the call');
    await expect(bar).toBeVisible();
    await meterMoves(a, 'in the call');
    await leaveCall(a);
    await expect(bar).toBeVisible();
    await meterMoves(a, 'after leaving the call');
    expect(await liveTracks(a, 'audio'), 'capture still holds a live microphone track after the call left').toBeGreaterThan(0);
    // The same capture throughout: one restarted by the join or the leave would have made a new tap.
    expect(await tapsMade(a), 'capture was not restarted by the call (no new capture tap)').toBe(tapsBefore);
    expect(await timersMade(a), 'one slice timer since the start (the recorder did not restart)').toBe(timersAtStart + 1);
    await stillTicking(a, timersAtStart, 'after leaving the call');
    await endAndCheckCleared(a, bar, timersAtStart);
  });

  test('9. call first, then capture: B keeps hearing A while A starts and stops the transcript', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    await join(a);
    await join(b);
    await expectHearsRemote(b);
    stats.transcriptsStarted += 1;
    const tapsBefore = await tapsMade(a);
    const timersAtStart = await timersMade(a);
    await a.getByTestId('call-start-transcript').click();
    const bar = a.getByTestId('room-capture-bar');
    await expect(bar).toBeVisible({ timeout: 30_000 });
    await meterMoves(a, 'capture started during the call');
    const tapsStarted = await tapsMade(a);
    expect(tapsStarted, 'starting the capture during the call made exactly one capture tap').toBe(tapsBefore + 1);
    expect(await timersMade(a), 'starting the capture started one slice timer').toBe(timersAtStart + 1);
    await expect(remoteSpeaking(b).first()).toBeVisible({ timeout: 15_000 });
    await expectStillHearing(b, 'after the transcript started');
    expect(await tapsMade(a), 'capture was not restarted while the call ran (no new capture tap)').toBe(tapsStarted);
    expect(await timersMade(a), 'one slice timer since the start (the recorder did not restart)').toBe(timersAtStart + 1);
    await stillTicking(a, timersAtStart, 'with the call running');
    await endAndCheckCleared(a, bar, timersAtStart);
    await expect(remoteSpeaking(b).first()).toBeVisible({ timeout: 15_000 });
    await expectStillHearing(b, 'after the transcript stopped');
    await expect(a.getByTestId('call-status')).toHaveAttribute('data-status', 'in-call');
  });

  test('10. screenshots: in-call with two people at 1280, 375, 320; idle at 375', async ({ browser }) => {
    const widths = [{ width: 1280, height: 800 }, { width: 375, height: 740 }, { width: 320, height: 640 }];
    const b = await person(browser, userNamed(1));
    await join(b);
    for (const size of widths) {
      const a = await person(browser, userNamed(0), size);
      await join(a);
      await expect(a.getByTestId('call-tile')).toHaveCount(2, { timeout: 15_000 });
      await a.waitForTimeout(1_500);
      await a.screenshot({ path: `${SHOTS}/in-call-${size.width}.png` });
      expect(await within(10_000, 'reading the page width', a.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))).toBe(true);
      await leaveCall(a);
    }
    const idle = await person(browser, userNamed(2), { width: 375, height: 740 });
    await idle.screenshot({ path: `${SHOTS}/idle-375.png` });
  });

  // ---- founder decision B (2026-11-19): regression tests for the shared call logic, steady tone -----------------
  test.describe('shared call logic (tone, every step limited)', () => {
    test.use({ actionTimeout: 15_000, navigationTimeout: 60_000 });

    test('11. camera off: B sees A\'s avatar and the name the database holds for A', async ({ browser }) => {
      const a = await person(browser, userNamed(0), undefined, { limits: true });
      const b = await person(browser, userNamed(1), undefined, { limits: true });
      const name = await dbName(userNamed(0));
      await join(a);
      await join(b);
      const tileOfA = remoteTiles(b).first();
      await turnCameraOn(a, 'A');
      await expect(tileOfA.getByTestId('call-video')).toBeVisible({ timeout: 20_000 });
      await a.getByTestId('call-camera').click();
      await expect(tileOfA.getByTestId('call-video')).toHaveCount(0, { timeout: 15_000 });
      await expect(tileOfA.getByTestId('person-avatar')).toBeVisible({ timeout: 5_000 });
      await expect(tileOfA.getByText(name, { exact: true }), 'A\'s name is shown on A\'s tile with the camera off').toBeVisible({ timeout: 5_000 });
    });

    test('12. pausing capture during the call: A is not muted in the call and B keeps hearing A', async ({ browser }) => {
      const a = await person(browser, userNamed(0), undefined, { limits: true });
      const b = await person(browser, userNamed(1), undefined, { limits: true });
      const tapsAtStart = await tapsMade(a);
      const timersAtStart = await timersMade(a);
      const bar = await startTranscript(a);
      await meterMoves(a, 'before the call');
      expect(await timersMade(a), 'starting the capture started one slice timer').toBe(timersAtStart + 1);
      const tapsBefore = await tapsMade(a);
      expect(tapsBefore, 'starting the capture made exactly one capture tap').toBe(tapsAtStart + 1);
      await join(a);
      await join(b);
      await expectHearsRemote(b);
      await hearingNow(b, 'B', 'before the pause');
      // The moment the bar shows the pause, stamped on the page's own clock as the DOM changes (watching starts before the
      // click), so the stop times below are compared on one clock with no runner delay in between.
      const pausedTap = tapsBefore - 1; // the tap the capture is using: the last one made before the pause
      await within(5_000, 'watching for the pause to show', a.evaluate(([timer, tap]) => {
        const w = window as unknown as { __pauseShownAt?: number; __pauseWatchedAt?: number; __pauseLiveAtClick?: { timer: boolean; tap: boolean }; __p1688: Probe };
        w.__pauseShownAt = undefined;
        w.__pauseWatchedAt = undefined;
        w.__pauseLiveAtClick = undefined;
        const shown = () => document.querySelector('[data-testid="room-capture-bar"] button[aria-pressed="true"]') !== null;
        // The click's own moment, and whether the timer and the tap were still running at it (a capture-phase listener on
        // the document runs before the app's handler): a stop before the Pause click, even in the same millisecond, fails below.
        const done = new AbortController(); // removed once it has stamped
        document.addEventListener('click', (e) => {
          if (!(e.target as Element | null)?.closest?.('[data-testid="room-capture-bar"] button[aria-label="Pause"]')) return;
          const t = w.__p1688.sliceTimers[timer];
          w.__pauseLiveAtClick = { timer: t !== undefined && t.clearedAt === undefined, tap: w.__p1688.tapNodes > tap && w.__p1688.tapStoppedAt[tap] === undefined };
          w.__pauseWatchedAt = Date.now();
          done.abort();
        }, { capture: true, signal: done.signal });
        const seen = new MutationObserver(() => { if (shown()) { seen.disconnect(); w.__pauseShownAt = Date.now(); } });
        seen.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed'] });
      }, [timersAtStart, pausedTap] as const));
      await bar.getByRole('button', { name: 'Pause' }).click({ timeout: 15_000 });
      await expect(bar.getByRole('button', { name: 'Resume' }), 'capture is paused').toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
      const { shownAt, watchedAt, liveAtClick } = await within(5_000, 'reading when the pause showed', a.evaluate(() => {
        const w = window as unknown as { __pauseShownAt?: number; __pauseWatchedAt?: number; __pauseLiveAtClick?: { timer: boolean; tap: boolean } };
        return { shownAt: w.__pauseShownAt ?? -1, watchedAt: w.__pauseWatchedAt ?? -1, liveAtClick: w.__pauseLiveAtClick ?? null };
      }));
      expect({ clicked: watchedAt > 0, shown: shownAt > 0 }, 'the page stamped the Pause click and the moment the pause showed').toEqual({ clicked: true, shown: true });
      expect(liveAtClick, "the recorder's slice timer and capture tap were both still running when Pause was clicked").toEqual({ timer: true, tap: true });
      // Pause stops the tap (slice-recorder stop() disconnects it and closes its audio context). That tap's own deliveries,
      // loud or not, are read 0.5 s after the pause shows (audio already posted by the audio thread arrives within
      // milliseconds) and must not grow through every paused check below, nor after Resume makes the next tap, while B
      // keeps hearing A: the call does not ride on capture's tap.
      await a.waitForTimeout(500);
      const quietFrom = await deliveriesOf(a, pausedTap);
      // The paused recorder's 13 s slice timer is cleared too (slice-recorder stop()): its tick count stays fixed.
      const ticksPaused = await ticksMade(a, timersAtStart);
      // Both stops happen in the recorder's stop(), which the pause runs in the effect that shows it: each within 0.5 s.
      const stops = await within(5_000, 'reading when the paused recorder stopped', a.evaluate(([timer, tap]) => {
        const p = (window as unknown as { __p1688: Probe }).__p1688;
        return { timer: p.sliceTimers[timer]?.clearedAt ?? null, tap: p.tapStoppedAt[tap] ?? null };
      }, [timersAtStart, pausedTap] as const));
      expect(stops.timer !== null && stops.timer >= watchedAt && stops.timer - shownAt <= 500, `the paused recorder's slice timer was cleared after the Pause click and within 0.5 s of the pause showing (${stops.timer === null ? 'not cleared' : `${stops.timer - shownAt} ms after it showed`})`).toBe(true);
      expect(stops.tap !== null && stops.tap >= watchedAt && stops.tap - shownAt <= 500, `the paused capture tap was disconnected after the Pause click and within 0.5 s of the pause showing (${stops.tap === null ? 'not disconnected' : `${stops.tap - shownAt} ms after it showed`})`).toBe(true);
      expect(quietFrom, 'the paused capture tap had delivered audio before the pause').toBeGreaterThan(0);
      // The call: not muted on either side, A's speaking mark still reaches B, and sound keeps arriving, sampled three times.
      await expect(a.getByTestId('call-mute')).toContainText('Mute microphone');
      await expectNotMuted(tileOfAOn(b), 5_000);
      await expect(remoteSpeaking(b).first()).toBeVisible({ timeout: 15_000 });
      for (const n of [1, 2, 3]) await hearingNow(b, 'B', `capture paused, sample ${n}`);
      // Pause stops the slice recorder and Resume starts one (room-capture-context.tsx pauseMedia, resumeMedia): the
      // join and the pause make no tap, and the resume exactly one.
      expect(await tapsMade(a), 'the join and the pause made no new capture tap').toBe(tapsBefore);
      expect(await deliveriesOf(a, pausedTap), 'no audio reached the paused capture tap while capture was paused').toBe(quietFrom);
      expect(await ticksMade(a, timersAtStart), 'the paused recorder\'s slice timer did not fire while paused').toBe(ticksPaused);
      await bar.getByRole('button', { name: 'Resume' }).click();
      await expect(bar.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 10_000 });
      await meterMoves(a, 'capture after resuming');
      await hearingNow(b, 'B', 'after resuming capture');
      expect(await deliveriesOf(a, pausedTap), 'the paused capture tap stayed stopped after Resume (the new tap carries the audio)').toBe(quietFrom);
      expect(await timersMade(a), 'resuming started exactly one new slice timer').toBe(timersAtStart + 2);
      // The resumed recorder's timer runs: it ticks (every 13 s), and the paused one still does not.
      await stillTicking(a, timersAtStart + 1, 'after resuming capture');
      expect(await ticksMade(a, timersAtStart), 'the paused recorder\'s slice timer stayed stopped after Resume').toBe(ticksPaused);
      expect(await tapsMade(a), 'resuming made exactly one new capture tap').toBe(tapsBefore + 1);
      await endAndCheckCleared(a, bar, timersAtStart + 1);
    });

    test('13. a call refused the microphone in a second tab shows its message and leaves the first tab\'s capture untouched', async ({ browser }) => {
      // In capture's own tab the call copies capture's live track and never asks the browser (mic-owner unit tests),
      // so a refusal cannot happen there. Where it can is a second tab of the same person: it opens its own microphone.
      const a = await person(browser, userNamed(0), undefined, { limits: true });
      const a2 = await a.context().newPage();
      a2.setDefaultTimeout(15_000);
      a2.setDefaultNavigationTimeout(60_000);
      // Stand-in for the person pressing Block: this tab's microphone requests reject as the browser rejects them.
      await a2.addInitScript(() => {
        const w = window as unknown as { __p1688Refused: number };
        w.__p1688Refused = 0;
        const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async (c) => {
          if (c && c.audio) {
            w.__p1688Refused += 1;
            throw new DOMException('Permission denied', 'NotAllowedError');
          }
          return ask(c);
        };
      });
      watch(a2);
      await within(60_000, 'signing in the second tab', setTestSession(a2, userNamed(0).email));
      await a2.goto('/tree/calls');
      await expect(a2.getByTestId('call-chat-id')).toBeVisible({ timeout: 30_000 });
      // Typed while capture is idle: once capture runs (in either tab) the chat id field locks.
      await a2.getByTestId('call-chat-id').fill(conv);
      await within(5_000, 'bringing tab 1 to the front', a.bringToFront());
      const tapsAtStart = await tapsMade(a);
      const timersAtStart = await timersMade(a);
      const bar = await startTranscript(a);
      await meterMoves(a, 'capture running before the refusal');
      expect(await tapsMade(a), 'starting the capture made exactly one capture tap').toBe(tapsAtStart + 1);
      expect(await timersMade(a), 'starting the capture started one slice timer').toBe(timersAtStart + 1);
      const captureTracks = await liveNow(a, 'A tab 1', 'audio');
      expect(captureTracks, 'capture holds a live microphone track').toBeGreaterThan(0);
      const tapsBefore = tapsAtStart + 1; // asserted above; not read again, so a restart in between is not absorbed
      await a2.getByTestId('call-join').click();
      await expect(a2.getByTestId('call-failure')).toHaveText('[copy] The microphone was refused, so the call did not start.', { timeout: 30_000 });
      await expect(a2.getByTestId('call-status')).toHaveAttribute('data-status', 'failed');
      expect(await within(5_000, 'reading the refusal count', a2.evaluate(() => (window as unknown as { __p1688Refused: number }).__p1688Refused)), 'the refusal really was what the call met').toBeGreaterThan(0);
      // The first tab's capture: still showing, still running (Pause offered, not Resume), meter moving, same live tracks.
      await expect(bar).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Pause' })).toBeVisible();
      // Tab 1 in front again, so its meter is drawn and the reads below test capture, not a tab that stopped drawing.
      await within(5_000, 'bringing tab 1 to the front', a.bringToFront());
      for (const n of [1, 2, 3]) {
        await meterMoves(a, `after the refusal, read ${n}`);
        await a.waitForTimeout(1_000);
      }
      expect(await liveNow(a, 'A tab 1', 'audio'), 'capture\'s microphone track count is unchanged').toBe(captureTracks);
      // The meter reads above came from the same capture: a capture restarted by the refusal would have made a new tap.
      expect(await tapsMade(a), 'capture was not restarted (no new capture tap)').toBe(tapsBefore);
      expect(await timersMade(a), 'one slice timer since the start (the recorder did not restart)').toBe(timersAtStart + 1);
      await stillTicking(a, timersAtStart, 'after the second tab was refused');
      await endAndCheckCleared(a, bar, timersAtStart);
    });

    test('14. signing out with the camera on ends the call and releases the camera and the microphone', async ({ browser }) => {
      const a = await person(browser, userNamed(0), undefined, { limits: true });
      const b = await person(browser, userNamed(1), undefined, { limits: true });
      await join(a);
      await join(b);
      await turnCameraOn(a, 'A');
      await expect(tileOfAOn(b).getByTestId('call-video')).toBeVisible({ timeout: 20_000 });
      expect(await liveNow(a, 'A', 'video'), 'camera live before signing out').toBeGreaterThan(0);
      expect(await liveNow(a, 'A', 'audio'), 'microphone live before signing out').toBeGreaterThan(0);
      await signOutPage(a, userNamed(0), 'A');
      endPerson(a);
      await expect(a.getByText('[copy] Sign in to use calls.')).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => liveNow(a, 'A', 'video'), { timeout: 10_000, message: 'every camera track ended after sign-out' }).toBe(0);
      await expect.poll(() => liveNow(a, 'A', 'audio'), { timeout: 10_000, message: 'every microphone track ended after sign-out' }).toBe(0);
      await expect(b.getByTestId('call-tile'), 'A left the call: B sees only its own tile').toHaveCount(1, { timeout: 20_000 });
    });

    test('15. a capture start abandoned during the call (by signing out, which also leaves the call): no microphone stays open or opens later', async ({ browser }) => {
      // On this page the bar, and its Stop, appear only once a start has finished, so the one way a person abandons a
      // start here is signing out, and signing out also takes them out of the call: the two happen together.
      // The start's room request is sent at once and its answer held back, then handed over after the sign-out and
      // well inside the app's 15 s room-entry limit (ROOM_ENTRY_TIMEOUT_MS), so the late answer meets the stopped-start
      // branch (room-capture-context.tsx: release the seat, never open the microphone), not the limit's failure path.
      const a = await person(browser, userNamed(0), undefined, { limits: true });
      const b = await person(browser, userNamed(1), undefined, { limits: true });
      await join(a);
      await join(b);
      await expectHearsRemote(b);
      let answered!: (status: number) => void;
      const answer = new Promise<number>((r) => { answered = r; });
      let release!: () => void;
      const released = new Promise<void>((r) => { release = r; });
      let deliver = true; // set false when the case fails before the hand-over: the held answer is then aborted, not delivered
      let delivered = false;
      let heldRoom = '';
      const handlers: Promise<void>[] = [];
      let roomRequests = 0;
      let requestAt = 0; // when the one room request reached the route (the click waits for actionability first)
      const settleErrors: string[] = []; // the held request not settled as intended (delivered, or aborted on failure)
      const isRpc = (r: { url(): string; method(): string }, name: string) => {
        if (r.method() !== 'POST') return false;
        try { return new URL(r.url()).pathname === `/rest/v1/rpc/${name}`; } catch { return false; }
      };
      await a.route((url) => url.pathname === '/rest/v1/rpc/enter_transcribe_room', (route) => {
        if (!isRpc(route.request(), 'enter_transcribe_room')) return route.continue();
        roomRequests += 1;
        if (roomRequests > 1) {
          // One start sends one room request; any other is refused before it can create a room, and fails the case below.
          const refused = route.abort().catch((err: Error) => { settleErrors.push(`refusing an extra room request: ${err.message}`); });
          handlers.push(refused);
          return refused;
        }
        requestAt = Date.now(); // the app's 15 s room-entry limit runs from about here (the request leaving), not the click
        const handler = (async () => {
          let response;
          try {
            // Its own limit, inside the finally's 15 s wait for this handler: the room is created (or not) before cleanup.
            response = await route.fetch({ timeout: 10_000 });
          } catch (e) {
            answered(0);
            await route.abort().catch((err: Error) => { settleErrors.push(`abort after a failed fetch: ${err.message}`); });
            settleErrors.push(`fetching the room request: ${(e as Error).message}`);
            return;
          }
          try {
            heldRoom = String(((await response.json()) as Array<{ room_id?: unknown }>)[0]?.room_id ?? '');
          } catch { /* read as no room below */ }
          answered(response.status());
          await released;
          if (deliver) await route.fulfill({ response }).catch((err: Error) => { settleErrors.push(`delivering the held answer: ${err.message}`); });
          else await route.abort().catch((err: Error) => { settleErrors.push(`aborting the held answer: ${err.message}`); });
        })();
        handlers.push(handler);
        return handler;
      });
      // Every room request this page sends, seen as it leaves (independent of the route's own count).
      let roomPosts = 0;
      a.on('request', (r) => { if (isRpc(r, 'enter_transcribe_room')) roomPosts += 1; });
      // Every seat release this page sends, with the room it names and the server's answer.
      const seatReleases: Array<{ room: string; status: Promise<number> }> = [];
      a.on('request', (r) => {
        if (!isRpc(r, 'end_transcribe_room_capture')) return;
        let room = '';
        try { room = String((r.postDataJSON() as { p_room_id?: unknown }).p_room_id ?? ''); } catch { /* read as no room */ }
        seatReleases.push({ room, status: r.response().then((res) => res?.status() ?? 0, () => 0) });
      });
      // The browser's own console line for that request if the server refuses it (it goes out signed out, and the
      // function is granted to signed-in callers only): only that resource's 401 or 403 line on A, decided per event.
      // Any other line, including a different status for it, still fails the case.
      const releaseLines: string[] = [];
      expectedLines.set(a, (m) => {
        if (!m.location().url.includes('/rest/v1/rpc/end_transcribe_room_capture') || !/^Failed to load resource: .*status of (401|403)\b/.test(m.text())) return false;
        releaseLines.push(clean(m.text()));
        return true;
      });
      let passed = false;
      try {
        const audioSoFar = await recordedNow(a, 'A', 'audio');
        stats.transcriptsStarted += 1;
        await a.getByTestId('call-start-transcript').click({ timeout: 10_000 });
        expect(await within(10_000, 'the held room request being answered', answer), 'the room request succeeded (its answer is held)').toBe(200);
        expect(heldRoom, 'the held answer names the room the start was given').toMatch(/^[0-9a-f-]{36}$/);
        await signOutPage(a, userNamed(0), 'A');
        endPerson(a);
        await expect(a.getByText('[copy] Sign in to use calls.')).toBeVisible({ timeout: 5_000 });
        // Sign-out let go of the call's microphone while the answer is still held: nothing waits on the late answer.
        await expect.poll(() => liveNow(a, 'A'), { timeout: 3_000, message: 'no live track while the room answer is still held' }).toBe(0);
        expect(requestAt, 'the room request reached the route').toBeGreaterThan(0);
        const heldFor = (Date.now() - requestAt) / 1000; // from the room request reaching the route, so a slow click is not counted
        expect(heldFor, 'the answer is handed over well inside the 15 s room-entry limit').toBeLessThan(10);
        expect(seatReleases.length, 'nothing released a seat before the held answer was handed over').toBe(0);
        delivered = true;
        release();
        // The positive signal that the stopped-start branch ran: it releases exactly the seat the held answer gave it.
        await expect.poll(() => seatReleases.filter((x) => x.room === heldRoom).length, { timeout: 15_000, message: 'a seat release naming the held room' }).toBeGreaterThan(0);
        const releaseStatus = await within(15_000, 'the seat release being answered', seatReleases.find((x) => x.room === heldRoom)!.status);
        console.log(`P1688 case 15: room answer held ${heldFor.toFixed(1)} s, delivered after sign-out; the stopped start sent its seat release for that room, answered ${releaseStatus}`);
        // Sent signed out, so the server may refuse it. That refusal is this case's expected outcome; the browser line it
        // logs was set aside above, and any line set aside when the release was NOT refused fails here.
        expect([200, 204, 401, 403], 'the seat release was answered').toContain(releaseStatus);
        // The abandoned start has finished now: no track live, and none opened or copied, now or 5 s later.
        await a.waitForTimeout(5_000);
        if (releaseStatus !== 401 && releaseStatus !== 403) expect(releaseLines, 'no refusal line when the release was not refused').toEqual([]);
        else {
          expect(releaseLines.length, 'at most one refusal line, for the one release').toBeLessThanOrEqual(1);
          expect(releaseLines.every((l) => l.includes(`status of ${releaseStatus}`)), `the refusal line names the status the release got (${releaseStatus})`).toBe(true);
        }
        expect(seatReleases.map((x) => x.room), 'exactly one seat release, for the held room').toEqual([heldRoom]);
        expect(roomRequests, 'the start sent exactly one room request').toBe(1);
        expectedLines.delete(a); // any refusal line from here on is unexpected and fails the case
        expect(await liveNow(a, 'A'), 'no live track after the start was abandoned and the call left').toBe(0);
        expect(await recordedNow(a, 'A', 'audio'), 'no microphone was opened or copied after the start was abandoned').toBe(audioSoFar);
        expect(await tapsMade(a), 'the abandoned start made no capture tap').toBe(0);
        expect(await timersMade(a), 'the abandoned start started no slice timer').toBe(0);
        await expect(a.getByTestId('room-capture-bar')).toHaveCount(0);
        await expect(b.getByTestId('call-tile'), 'A left the call: B sees only its own tile').toHaveCount(1, { timeout: 20_000 });
        passed = true;
      } finally {
        expectedLines.delete(a); // also when a check above failed: teardown's lines are never excused
        if (!delivered) deliver = false;
        release();
        const cleanup: string[] = [];
        // The held handler must finish before the rooms are ended, or a room it is still creating would be missed. The
        // route itself stays until the page closes, so a late duplicate is still refused and can never create a room.
        const drained = async () => { for (let n = -1; n !== handlers.length;) { n = handlers.length; await Promise.all(handlers); } };
        await within(15_000, 'the held route handlers finishing', drained()).catch((e: Error) => { cleanup.push(e.message); });
        cleanup.push(...settleErrors);
        // Counted again after the hand-over has settled: a late duplicate fails a case that otherwise passed.
        if (passed && roomPosts !== 1) cleanup.push(`the page sent ${roomPosts} room requests in all, not 1`);
        if (passed && seatReleases.length !== 1) cleanup.push(`the page sent ${seatReleases.length} seat releases in all, not 1`);
        // A seat release refused while signed out leaves the room open; end it so the next case gets a fresh room.
        const left = await endOpenRooms('after case 15').catch((e: Error) => { cleanup.push(e.message); return 0; });
        console.log(`P1688 case 15: open capture rooms ended by the test afterwards: ${left}`);
        if (cleanup.length) {
          console.log(clean(`P1688 case 15 cleanup FAILED: ${cleanup.join('; ')}`));
          // eslint-disable-next-line no-unsafe-finally -- only when the case itself passed, so it never hides the case's own error
          if (passed) throw new Error(clean(`case 15 cleanup failed: ${cleanup.join('; ')}`));
        }
      }
    });
  });

  // ---- founder decision B: the transcript itself, with a speaking stand-in microphone -------------------------------
  // A stored row carries only the time it was stored, and a slice can wait behind earlier ones, so storage time cannot say
  // when its audio was recorded. Each slice upload names its sequence number instead, and the recorder emits slice n at a
  // fixed beat (SLICE_INTERVAL_MS after the one before; slice-recorder.ts), covering the 14 s before it (13 s plus a 1 s
  // lead-in). The page records when that timer fires, on its own clock (installProbe), so each slice's audio window is
  // known: it ends at its tick and starts 14 s earlier, and never before the start was clicked. A phase is scored on the
  // slices whose whole window falls inside it, from the server's own answers, and each stored line is then matched to a
  // row of its own in the room.
  test.describe('speaking stand-in microphone', () => {
    test.use({ actionTimeout: 15_000, navigationTimeout: 60_000 });
    let speech: Browser | null = null;
    let wav = '';

    const SLICE_INTERVAL_MS = 13_000; // the recorder's timer (installProbe watches it)
    const SLICE_AUDIO_MS = 14_000; // SLICE_INTERVAL_MS + LEAD_IN_MS
    const LAG_MS = 250; // samples reach the recorder a few milliseconds after they are spoken: a margin for that
    // An 80 s phase holds at least four whole windows ((80 - 14.25) / 13 = 5.06, less one for alignment), so the three
    // the checks require leave a slice to spare (one may be silence or a repeated line).
    const PHASE_MS = 80_000;

    test.beforeAll(async ({ playwright }) => {
      if (!LIVE) return;
      test.setTimeout(150_000); // writing the voice (up to 60 s) and launching its browser (up to 60 s)
      wav = writeSpeechWav();
      const made = wav;
      process.once('exit', () => fs.rmSync(path.dirname(made), { recursive: true, force: true })); // a worker that dies before afterAll
      const launching = playwright.chromium.launch({
        args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
      });
      speech = await within(60_000, 'launching the speaking browser', launching).catch((e: Error) => {
        launching.then((b) => b.close(), () => undefined).catch(() => undefined); // a launch that lands after its limit is closed, not left running
        throw e;
      });
    });

    test.afterAll(async () => {
      test.setTimeout(60_000); // closing the speaking browser (up to 30 s)
      try {
        if (speech) await within(30_000, 'closing the speaking browser', speech.close());
      } finally {
        if (wav) fs.rmSync(path.dirname(wav), { recursive: true, force: true });
      }
    });

    const speaker = () => {
      if (!speech) throw new Error('the speaking browser did not launch');
      return speech;
    };

    /** Slice uploads whose body this file could not read (checked by every phase and after End; reset per test). */
    const unreadable: string[] = [];
    test.beforeEach(() => { unreadable.length = 0; });

    /** One slice upload: its room and sequence number, when it left, and the server's answer. */
    interface SliceSend { room: string; seq: number; sentAt: number; status?: number; text?: string; afterEnd?: boolean; reason?: string; last?: boolean; closing?: boolean }

    /** Records every slice upload the page sends (the wake-up request carries no sequence and is skipped). */
    function watchSlices(p: Page): SliceSend[] {
      const sends: SliceSend[] = [];
      const byRequest = new Map<Request, SliceSend>();
      // Whether this room's End had already left, read on the page's own response event: the same moment the watch()
      // check reads it (End requests change roomEnds only on request events), so the two checks cannot disagree.
      p.on('response', (res) => {
        const send = byRequest.get(res.request());
        if (send) send.afterEnd = roomEnds.has(send.room);
      });
      p.on('request', (r) => {
        if (r.method() !== 'POST' || !r.url().includes('/functions/v1/transcribe-slice')) return;
        // P1861: `last` and `closing` mark the run's final piece; an end marker has no `audio` and is read the same way.
        let body: { roomId?: unknown; sequence?: unknown; warmup?: unknown; last?: unknown; closing?: unknown } = {};
        try { body = (r.postDataJSON() ?? {}) as typeof body; } catch { /* read as unreadable below */ }
        if (body.warmup === true) return; // the wake-up request carries no slice
        if (typeof body.sequence !== 'number' || typeof body.roomId !== 'string') {
          unreadable.push('a transcribe-slice upload without a room and a sequence'); // the upload's shape changed: fail by name, not by a 2-minute wait
          return;
        }
        const send: SliceSend = { room: body.roomId, seq: body.sequence, sentAt: Date.now(), last: body.last === true, closing: body.closing === true };
        sends.push(send);
        byRequest.set(r, send);
        r.response().then(async (res) => {
          // The status counts as the answer as soon as it arrives; the body (the stored line) is read within 15 s.
          let text = '';
          try {
            const answer = res ? ((await within(15_000, 'reading a slice answer', res.json())) as { text?: unknown; error?: unknown }) : {};
            if (typeof answer.error === 'string') send.reason = clean(answer.error);
            else if (res && !res.ok()) send.reason = 'an answer without an error text';
            // transcribe-slice answers every accepted slice with a string text ('' for silence); any other shape is broken.
            if (res && res.ok() && typeof answer.text !== 'string') throw new Error('no string text');
            text = typeof answer.text === 'string' ? answer.text : '';
          } catch {
            // A refused upload's body may be anything (its status fails the phase); an accepted one must be readable,
            // or a hung or broken answer would pass as a slice with nothing to say.
            if (res && res.ok()) unreadable.push(clean(`answer to slice ${send.seq} of room ${send.room}`));
            else if (send.reason === undefined) send.reason = 'answer could not be read';
          }
          send.text = text;
          send.status = res ? res.status() : 0;
        }).catch(() => { send.text = ''; send.status = 0; });
      });
      return sends;
    }

    /** What one capture's phases share: its page, room, when its start was clicked, and the rows already credited. */
    interface Capture { page: Page; room: string; clickAt: number; timersBefore: number; taps: number; credited: Set<string> }

    /** The tick times of this capture's one slice timer: a second timer means the recorder restarted. Tick times are the
     * page's clock and `from`/`to` the runner's: both read the same machine's wall clock (the browser runs locally). */
    async function ticksOf(cap: Capture, label: string): Promise<number[]> {
      const timers = await within(10_000, `${label}: reading the slice timer`, cap.page.evaluate(
        (before) => (window as unknown as { __p1688: Probe }).__p1688.sliceTimers.slice(before).map((t) => t.ticks),
        cap.timersBefore,
      ));
      expect(timers.length, `${label}: one slice timer since the start (the recorder did not restart)`).toBe(1);
      expect(await tapsMade(cap.page), `${label}: no new capture tap since the start (the capture did not restart)`).toBe(cap.taps);
      return timers[0];
    }

    /**
     * The slices whose audio window lies wholly inside [from, to] (read after `to`, so the set is complete), once every
     * one of them has been answered (up to 110 s after `to`), and what they hold. Slice n's window is
     * [max(click, tick n - 14 s - lag), tick n]: no audio of this capture exists before its start was clicked.
     */
    async function phase(sends: SliceSend[], cap: Capture, from: number, to: number, label: string) {
      const mine = () => sends.filter((x) => x.room === cap.room);
      const ticks = await ticksOf(cap, label);
      const expected = ticks
        // Slice 0 has nothing before it to overlap, so it holds one interval; every later slice holds SLICE_AUDIO_MS.
        .map((tick, n) => ({ n, start: Math.max(cap.clickAt, tick - (n === 0 ? SLICE_INTERVAL_MS : SLICE_AUDIO_MS) - LAG_MS), end: tick }))
        .filter((w) => w.end <= to && w.start >= from)
        .map((w) => w.n);
      expect(expected.length, `${label}: whole slices inside the phase (ticks ${JSON.stringify(ticks.map((t) => Math.round((t - cap.clickAt) / 100) / 10))} s after the click)`).toBeGreaterThanOrEqual(3);
      // The answer that counts for slice n: its last send (sends are never retried, so a second send is caught below).
      const answerOf = (n: number) => mine().filter((x) => x.seq === n && x.status !== undefined).pop();
      // A scored slice may sit third in the sender's queue (it holds 3, the one being sent included): the slice ahead may
      // have just begun, so three slices each wait for the session (15 s) and send (15 s), 90 s, and this test then reads
      // the last answer's body (up to 15 s): 105 s, and 5 s more.
      const deadline = Math.max(Date.now() + 1_000, to + 110_000);
      for (;;) {
        expect(unreadable, `${label}: slice uploads with a body this test cannot read`).toEqual([]);
        if (expected.every((n) => answerOf(n))) break;
        if (Date.now() > deadline) {
          throw new Error(`${label}: slices ${JSON.stringify(expected)} were not all sent and answered within 110 s of the phase's end (answered: ${JSON.stringify(mine().filter((x) => x.status !== undefined).map((x) => x.seq))})`);
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      expectEachSentOnce(sends, cap, label);
      const inPhase = expected.map((n) => answerOf(n)!);
      const stored = inPhase.filter((x) => x.status === 200 && (x.text ?? '').trim());
      // Each stored line takes a row of the room with the same text that no slice has taken before, so one row can
      // never vouch for two answers (the voice loops, so the same line can be heard twice).
      const rows = await rowsOf(cap.room);
      const missingFromRows: number[] = [];
      for (const x of stored) {
        const row = rows.find((r) => !cap.credited.has(r.id) && r.text.trim() === (x.text ?? '').trim());
        if (row) cap.credited.add(row.id);
        else missingFromRows.push(x.seq);
      }
      const text = stored.map((x) => x.text).join(' ');
      const result = {
        slices: inPhase.length,
        refused: inPhase.filter((x) => x.status !== 200).map((x) => `${x.seq}:${x.status}`),
        stored: stored.length,
        missingFromRows,
        vocab: vocabShare(text),
        text,
      };
      console.log(`P1688 ${label}: ${result.slices} whole slices (sequence ${expected.join(',')}), ${result.stored} stored, ${(result.vocab * 100).toFixed(0)}% of the script's words, refused ${JSON.stringify(result.refused)}: "${clean(text).slice(0, 240)}"`);
      expect(result.refused, `${label}: every slice of the phase was accepted`).toEqual([]);
      expect(result.stored, `${label}: slices that stored a transcript line`).toBeGreaterThanOrEqual(3);
      expect(result.missingFromRows, `${label}: every stored line has a row of its own in the room`).toEqual([]);
      expect(result.vocab, `${label}: share of the script's distinct words in those lines`).toBeGreaterThanOrEqual(0.6);
      return result;
    }

    /** One recorder numbers its slices once: a number sent twice means a restart or a repeated send. Checked by every phase and after End. */
    function expectEachSentOnce(sends: SliceSend[], cap: Capture, label: string) {
      const seqs = sends.filter((x) => x.room === cap.room).map((x) => x.seq);
      expect(new Set(seqs).size, `${label}: each slice number sent once (sequence ${JSON.stringify(seqs)})`).toBe(seqs.length);
    }

    /**
     * After End: every slice upload this capture sent has its answer and nothing new has left for 46 s (the sender holds
     * at most 3 queued slices, each of which may wait 15 s for its session and then give up without a request: 3 x 15 s
     * and a second, counted from the last answer; up to 165 s), then the recorder never restarted, and then, with no page read after them: no slice
     * number was sent twice, no upload was unreadable, and every upload was accepted (a 410 only for a slice that raced End).
     */
    async function expectCaptureDrained(sends: SliceSend[], cap: Capture) {
      const QUIET_MS = 46_000;
      const mine = () => sends.filter((x) => x.room === cap.room);
      let seen = -1;
      let seenDone = -1;
      let changedAt = Date.now();
      await expect.poll(() => {
        // The quiet clock restarts when a send leaves AND when one is answered: the sender takes the next queued
        // slice only after the previous answer, so the quiet that matters begins at the last answer.
        const n = mine().length;
        const done = mine().filter((x) => x.status !== undefined).length;
        if (n !== seen || done !== seenDone) { seen = n; seenDone = done; changedAt = Date.now(); }
        return n === done && Date.now() - changedAt >= QUIET_MS;
      }, { timeout: 165_000, intervals: [2_000], message: 'every slice upload answered, and none new for 46 s, after End' }).toBe(true);
      await ticksOf(cap, 'through the end of capture');
      expectEachSentOnce(sends, cap, 'through the end of capture');
      expect(unreadable, 'slice uploads with a body this test cannot read, through the end of capture').toEqual([]);
      // Every slice this capture sent, scored or not, was accepted. End stops the recorder and tells the server at once, so
      // a slice in flight at the click, or the final partial slice, can race the End: a 410 with an ended reason is the
      // server's answer to that, allowed only when the answer came after this room's End request left.
      const refused = mine()
        .filter((x) => x.status !== 200 && !(x.status === 410 && x.afterEnd && ENDED_REASONS.includes(x.reason ?? '')))
        .map((x) => clean(`${x.seq}:${x.status}${x.reason ? ` (${x.reason})` : ''}`));
      expect(refused, 'every slice upload was accepted, through the end of capture (a 410 only for a slice that raced End)').toEqual([]);
      // The archive ceiling's own control: its URL tests saw this run's archive traffic (a test that matched nothing would cap nothing).
      expect({ signs: archive.signs > archiveBefore.signs, puts: archive.puts > archiveBefore.puts, reserves: archive.reserves > archiveBefore.reserves }, 'the archive ceiling counted this case\'s signing calls, PUTs and chunk-number calls').toEqual({ signs: true, puts: true, reserves: true });
    }

    /** Starts capture from A and returns its bar and what its phases share (clickAt: taken before the start is clicked). */
    async function startCapture(a: Page) {
      const prior = await roomIdsNow();
      // Timers started from here on are this capture's (counted on the page, so no clock is compared across processes).
      const timersBefore = await timersMade(a);
      const tapsAtStart = await tapsMade(a);
      const clickAt = Date.now();
      const bar = await startTranscript(a);
      const cap: Capture = { page: a, room: await thisCasesRoom(prior), clickAt, timersBefore, taps: -1, credited: new Set() };
      await meterMoves(a, 'capture alone');
      cap.taps = await tapsMade(a); // the capture's tap exists once its meter moves; every later read must match it
      expect(cap.taps, 'starting the capture made exactly one capture tap').toBe(tapsAtStart + 1);
      expect(await timersMade(a), 'starting the capture started one slice timer').toBe(timersBefore + 1);
      return { bar, cap };
    }

    /** P1802: the bar's words while muted in the call (STATUS.muted and SHORT.muted, capture-status.ts). */
    const MUTED_WORDS = 'Muted';
    /** How long each person stays muted: two whole slice periods and more. */
    const MUTED_SPAN_MS = 32_000;

    /** Clicks `testId` on `p` and returns the click's moment on the page clock (a capture-phase listener, before the app). */
    async function clickStamped(p: Page, testId: string, label: string): Promise<number> {
      await within(5_000, `${label}: watching for the click`, p.evaluate((id) => {
        const w = window as unknown as { __clickedAt?: number };
        w.__clickedAt = undefined;
        const done = new AbortController();
        document.addEventListener('click', (e) => {
          if (!(e.target as Element | null)?.closest?.(`[data-testid="${id}"]`)) return;
          w.__clickedAt = Date.now();
          done.abort();
        }, { capture: true, signal: done.signal });
      }, testId));
      await p.getByTestId(testId).click();
      const at = await within(5_000, `${label}: reading when the click landed`, p.evaluate(() => (window as unknown as { __clickedAt?: number }).__clickedAt ?? -1));
      expect(at, `${label}: the click was seen on the page`).toBeGreaterThan(0);
      return at;
    }

    interface MutedSpan {
      /** The page holding the call, where Mute is pressed. */
      presser: Page;
      /** The page that records this person's transcript (the same page, or another tab of theirs). */
      recorder: Page;
      bar: Locator;
      mine: SliceSend[];
      /** The other person's slices, whose lines must keep arriving (none in a one-person case). */
      theirs?: SliceSend[];
      room: string;
      label: string;
      /** How the mute ends: Unmute (the default), or leaving the call while muted (a transcript that runs on resumes). */
      end?: 'unmute' | 'leave';
      /** Name for screenshots of the muted bar at desktop, 375 px and 320 px wide (visual QA), taken during the span. */
      shots?: string;
    }

    /**
     * The muted bar on `p` at each width, each resize confirmed by the page's own innerWidth before the picture. At each
     * width the words are drawn whole (a word kept for assistive tech only is in the text too, but 1 px wide); every
     * control lies inside the bar; nothing says "Transcribing into". Each width logs its layout.
     */
    async function shootMutedBar(p: Page, bar: Locator, name: string) {
      const size = p.viewportSize();
      fs.mkdirSync(SHOTS, { recursive: true });
      for (const width of [1280, 375, 320]) {
        await p.setViewportSize({ width, height: 800 });
        await expect.poll(() => p.evaluate(() => window.innerWidth), { timeout: 5_000, message: `the page is ${width} px wide` }).toBe(width);
        await expect(bar.getByTestId('room-capture-bar-status'), `${name} at ${width} px: the status says muted`).toHaveText(MUTED_WORDS);
        const fit = await within(5_000, `measuring the muted bar at ${width} px`, bar.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const words = el.querySelector('[data-testid="room-capture-bar-status"]') as HTMLElement | null;
          const wordsBox = words?.getBoundingClientRect();
          const outside = [...el.querySelectorAll('button')].map((b) => ({ b, r: b.getBoundingClientRect() }))
            .filter(({ r }) => r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5))
            .map(({ b, r }) => `${b.getAttribute('aria-label') ?? b.textContent} at ${Math.round(r.left)}-${Math.round(r.right)} of ${Math.round(box.left)}-${Math.round(box.right)}`);
          const row = el.querySelector('[data-testid="room-capture-bar-row"]');
          return {
            wordsWidth: wordsBox ? Math.round(wordsBox.width) : 0,
            wordsText: words?.innerText ?? null,   // what is rendered: hidden children do not count
            whole: !!words && words.scrollWidth <= words.clientWidth,
            // Why the words do not fit, when they do not: what they need, and what each item of the row takes.
            layout: `words ${words?.clientWidth ?? 0}/${words?.scrollWidth ?? 0} px; row ${Math.round(row?.getBoundingClientRect().width ?? 0)} px: `
              + [...(row?.children ?? [])].map((c) => `${c.getAttribute('data-testid') ?? c.tagName.toLowerCase()} ${Math.round(c.getBoundingClientRect().width)}`).join(', '),
            outside,
            // The server's destination and a chat's link both read "Transcribing into …" (review round 7: the chat's link).
            transcribingInto: /Transcribing into/.test((el as HTMLElement).innerText),
          };
        }));
        expect(fit.outside, `${name} at ${width} px: every control inside the bar`).toEqual([]);
        expect(fit.transcribingInto, `${name} at ${width} px: no "Transcribing into" while muted`).toBe(false);
        console.log(`P1802 ${name} at ${width} px: ${fit.layout}`);
        // The status itself says it (not some other text in the bar), drawn (a word for assistive tech only is 1 px wide) and
        // whole, at every width.
        expect(fit.wordsText, `${name} at ${width} px: the status's own words`).toBe(MUTED_WORDS);
        expect(fit.wordsWidth, `${name} at ${width} px: the muted words are drawn (${fit.layout})`).toBeGreaterThanOrEqual(30);
        expect(fit.whole, `${name} at ${width} px: the muted words are drawn whole (${fit.layout})`).toBe(true);
        await p.screenshot({ path: path.join(SHOTS, `${name}-${width}.png`) });
      }
      if (size) await p.setViewportSize(size);
    }

    /**
     * P1802: Mute is pressed in the call. From the press (its click on the page clock) no slice of this person's is cut or
     * sent: the recorder's slice timer is cleared and no new one starts, and every send in the span is a slice cut before
     * the press; their bar says so; the other person's slices keep storing lines. When the mute ends, their next slice
     * leaves within one live slice period and a line of theirs is stored again.
     */
    async function mutedSpan(o: MutedSpan) {
      const { presser, recorder, bar, mine, room, label } = o;
      const timerIndex = (await timersMade(recorder)) - 1;
      expect(await timerCleared(recorder, timerIndex), `${label}: recording before the press`).toBe(false);
      const pressAt = await clickStamped(presser, 'call-mute', `${label}, Mute`);
      await expect(bar, `${label}: the bar says muted`).toContainText(MUTED_WORDS, { timeout: 5_000 });
      const atPress = await within(5_000, `${label}: reading the slice timer at the press`, recorder.evaluate((i) => {
        const t = (window as unknown as { __p1688: Probe }).__p1688.sliceTimers[i];
        return { clearedAt: t?.clearedAt ?? -1, ticks: t?.ticks ?? [] };
      }, timerIndex));
      expect(atPress.clearedAt >= pressAt && atPress.clearedAt <= pressAt + 2_000,
        `${label}: the recorder stopped at the press (cleared ${atPress.clearedAt < 0 ? 'never' : `${atPress.clearedAt - pressAt} ms after it`})`).toBe(true);
      const cutBefore = atPress.ticks.filter((t) => t < pressAt).length;
      // In the call's own tab the timer stops inside the press. Another tab hears it a moment later: a slice cut in that
      // moment is held back by the send itself (checked below), so only the same tab must show no tick at all.
      if (presser === recorder) expect(atPress.ticks.length - cutBefore, `${label}: no slice cut after the press`).toBe(0);
      if (o.shots) await shootMutedBar(recorder, bar, o.shots);
      await presser.waitForTimeout(Math.max(0, pressAt + MUTED_SPAN_MS - Date.now()));
      expect(await timersMade(recorder), `${label}: no recorder started while muted`).toBe(timerIndex + 1);
      await expect(bar, `${label}: still muted at the end of the span`).toContainText(MUTED_WORDS);
      const endAt = Date.now();
      // Every send of this person's in the span carries a slice cut before the press (slice n is cut at tick n), except ONE
      // closing body (P1861): the run's final piece, or the end marker, is cut inside the stop at the press, holds audio
      // recorded before it, and numbers the next slice (seq == cutBefore). It must say last and closing; anything else fails.
      const after = mine.filter((x) => x.room === room && x.sentAt >= pressAt && x.sentAt < endAt && x.seq >= cutBefore);
      const closingBodies = after.filter((x) => x.last === true && x.closing === true && x.seq === cutBefore);
      expect(closingBodies.length, `${label}: at most one closing body after the press`).toBeLessThanOrEqual(1);
      const leaked = after.filter((x) => !closingBodies.includes(x));
      expect(leaked.map((x) => x.seq), `${label}: slices sent while muted that were cut after the press`).toEqual([]);
      if (o.theirs) {
        const theirs = o.theirs;
        await expect.poll(() => theirs.some((x) => x.room === room && x.sentAt >= pressAt && x.sentAt < endAt && x.status === 200 && (x.text ?? '').trim().length > 0),
          { timeout: 60_000, intervals: [1_000], message: `${label}: the other person's lines kept arriving while this person was muted` }).toBe(true);
      }
      if (o.end === 'leave') await leaveCall(presser);
      else await presser.getByTestId('call-mute').click();
      const resumedAt = Date.now();
      await expect(bar, `${label}: the bar no longer says muted`).not.toContainText(MUTED_WORDS, { timeout: 5_000 });
      // The next slice leaves within one live slice period (the tap's start-up and a send's own wait aside)...
      await expect.poll(() => mine.some((x) => x.room === room && x.sentAt > resumedAt),
        { timeout: SLICE_INTERVAL_MS + 7_000, intervals: [500], message: `${label}: a slice left within a slice period of the mute ending` }).toBe(true);
      // ...and a line of this person's is stored again.
      await expect.poll(() => mine.some((x) => x.room === room && x.sentAt > resumedAt && x.status === 200 && (x.text ?? '').trim().length > 0),
        { timeout: 60_000, intervals: [1_000], message: `${label}: a line was stored after the mute ended` }).toBe(true);
      console.log(`P1802 ${label}: ${cutBefore} slices cut before the press, none sent from after it; recorder cleared ${atPress.clearedAt - pressAt} ms after the press`);
    }

    // P1802 reverses this case's old rule ("with A muted in the call, A's transcript keeps arriving", P1688): muted in the
    // call now means nothing of that person reaches the transcript. The call's own silence while muted is case 4's.
    test('S1. muted in the call, nothing of that person reaches the transcript (starter, then joiner); the other\'s lines continue; unmuting brings them back', async ({ baseURL }) => {
      test.setTimeout(900_000); // the steps at slow times, two muted spans (32 s and up to 60 s each for answers), two resumes (80 s each), teardown in afterEach
      await endOpenRooms('before S1');
      const a = await person(speaker(), userNamed(0), undefined, { limits: true, baseURL });
      const b = await person(speaker(), userNamed(1), undefined, { limits: true, baseURL });
      const sendsA = watchSlices(a);
      const sendsB = watchSlices(b);
      const { bar: barA, cap } = await startCapture(a);   // A starts the transcript
      await join(a);
      await join(b);
      await expectHearsRemote(b);
      // B joins it from inside the call: the page hides the chat field during a call and keeps Start transcript, for the
      // call's own chat (startTranscript needs the field, so it is not used here).
      stats.transcriptsStarted += 1;
      await b.getByTestId('call-start-transcript').click();
      const barB = b.getByTestId('room-capture-bar');
      await expect(barB).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => sendsB.length, { timeout: 30_000, message: 'B sends a slice' }).toBeGreaterThan(0);
      expect(sendsB[0].room, 'B joined the transcript A started').toBe(cap.room);
      await mutedSpan({ presser: a, recorder: a, bar: barA, mine: sendsA, theirs: sendsB, room: cap.room, label: 'S1 starter muted', shots: 'p1802-muted-bar-in-call' });
      await mutedSpan({ presser: b, recorder: b, bar: barB, mine: sendsB, theirs: sendsA, room: cap.room, label: 'S1 joiner muted' });
      await leaveCall(a);
      await leaveCall(b);
      // Stop, as the case's own step. B is still in the transcript, so A's Stop asks first (P1783). On this page a Stop ends
      // only the presser's own seat (end_transcribe_room_capture with p_stop; only a chat call reads it as a Stop for
      // everyone), so B then stops theirs, alone by then and not asked. A mute restarts the recorder, so each page's
      // recorder is its latest slice timer.
      const lastA = (await timersMade(a)) - 1;
      const lastB = (await timersMade(b)) - 1;
      expect([lastA + 1, lastB + 1], 'S1: two recorders each (the start, and the resume after the unmute)').toEqual([2, 2]);
      await barA.getByTestId('room-capture-bar-end').click({ timeout: 15_000 });
      await a.getByTestId('stop-confirm-stop').click({ timeout: 15_000 });
      await expect(barA, 'S1: Stop ended A\'s transcript').toHaveCount(0, { timeout: END_WAIT_MS });
      await barB.getByTestId('room-capture-bar-end').click({ timeout: 15_000 });
      await expect(barB, 'S1: Stop ended B\'s transcript').toHaveCount(0, { timeout: END_WAIT_MS });
      expect(await timerCleared(a, lastA), 'S1: A\'s recorder stopped').toBe(true);
      expect(await timerCleared(b, lastB), 'S1: B\'s recorder stopped').toBe(true);
      expect([await timersMade(a), await timersMade(b)], 'S1: no recorder started by the Stops').toEqual([lastA + 1, lastB + 1]);
      // Each unmute restarted that person's recorder (numbered from 0 again): each slice is still sent once.
      const seqsOf = (sends: SliceSend[]) => sends.filter((x) => x.room === cap.room).map((x) => x.seq);
      expect(sliceRunProblems(seqsOf(sendsA), lastA + 1), `S1 A: each slice sent once (${JSON.stringify(seqsOf(sendsA))})`).toEqual([]);
      expect(sliceRunProblems(seqsOf(sendsB), lastB + 1), `S1 B: each slice sent once (${JSON.stringify(seqsOf(sendsB))})`).toEqual([]);
      expect(unreadable, 'slice uploads with a body this test cannot read').toEqual([]);
    });

    // No call and no LiveKit minutes: another tab of the same browser says "muted" the way a muted call tab does (its
    // entry in localStorage), which is the cross-tab path S1b drives with a real call.
    test('S1c. a mute published by another tab pauses this tab\'s transcript, and its bar keeps the words and every control at 1280, 375 and 320 px', async ({ baseURL }) => {
      test.setTimeout(300_000);
      await endOpenRooms('before S1c');
      const recorder = await person(speaker(), userNamed(0), undefined, { limits: true, baseURL });
      const sends = watchSlices(recorder);
      const { bar, cap } = await startCapture(recorder);
      await expect.poll(() => sends.some((x) => x.room === cap.room && x.status === 200), { timeout: 40_000, message: 'transcribing' }).toBe(true);
      const other = await recorder.context().newPage();
      watch(other);
      await other.goto('/');
      const timerIndex = (await timersMade(recorder)) - 1;
      await within(5_000, 'muting from the other tab', other.evaluate((key) => localStorage.setItem(key, JSON.stringify({ 'e2e-other-tab': Date.now() + 120_000 })), CALL_MUTE_STORAGE_KEY));
      await expect(bar, 'S1c: the bar says muted').toContainText(MUTED_WORDS, { timeout: 5_000 });
      expect(await timerCleared(recorder, timerIndex), 'S1c: the recorder stopped').toBe(true);
      await shootMutedBar(recorder, bar, 'p1802-muted-bar-short');
      await within(5_000, 'unmuting from the other tab', other.evaluate((key) => localStorage.removeItem(key), CALL_MUTE_STORAGE_KEY));
      await expect(bar, 'S1c: the bar no longer says muted').not.toContainText(MUTED_WORDS, { timeout: 5_000 });
      // The bar changes when the resume is asked for; its recorder opens a moment later (the audio worklet starts).
      await expect.poll(() => timersMade(recorder), { timeout: 15_000, message: 'S1c: the unmute started one new recorder' }).toBe(timerIndex + 2);
      const last = timerIndex + 1;
      await bar.getByTestId('room-capture-bar-end').click({ timeout: 15_000 });
      await expect(bar, 'S1c: Stop ended the transcript').toHaveCount(0, { timeout: END_WAIT_MS });
      expect(await timerCleared(recorder, last), 'S1c: the recorder stopped at Stop').toBe(true);
      expect(await timersMade(recorder), 'S1c: no recorder started by the Stop').toBe(last + 1);
      const seqs = sends.filter((x) => x.room === cap.room).map((x) => x.seq);
      expect(sliceRunProblems(seqs, last + 1), `S1c: each slice sent once (${JSON.stringify(seqs)})`).toEqual([]);
    });

    test('S1b. a transcript started before the call, in another tab: Mute in the call tab pauses it, Unmute resumes it, and leaving the call while muted resumes it', async ({ baseURL }) => {
      test.setTimeout(600_000);
      await endOpenRooms('before S1b');
      const user = userNamed(0);
      const recorder = await person(speaker(), user, undefined, { limits: true, baseURL });
      const sends = watchSlices(recorder);
      const { bar, cap } = await startCapture(recorder);   // the transcript runs before any call, in its own tab
      // The same person, a second tab of the same browser: it holds the call; the capture stays in the first tab.
      const callTab = await recorder.context().newPage();
      callTab.setDefaultTimeout(15_000);
      watch(callTab);
      await within(60_000, `signing in ${user.name} in a second tab`, setTestSession(callTab, user.email));
      await callTab.goto('/tree/calls');
      await join(callTab);
      await expect.poll(() => sends.some((x) => x.room === cap.room && x.status === 200), { timeout: 40_000, message: 'the first tab is transcribing' }).toBe(true);
      await mutedSpan({ presser: callTab, recorder, bar, mine: sends, room: cap.room, label: 'S1b muted in the call tab', shots: 'p1802-muted-bar-other-tab' });
      await mutedSpan({ presser: callTab, recorder, bar, mine: sends, room: cap.room, label: 'S1b left the call while muted', end: 'leave' });
      // Stop, as the case's own step (alone in the transcript, so not asked).
      const last = (await timersMade(recorder)) - 1;
      expect(last + 1, 'S1b: three recorders (the start, the resume after the unmute, the resume after leaving)').toBe(3);
      await bar.getByTestId('room-capture-bar-end').click({ timeout: 15_000 });
      await expect(bar, 'S1b: Stop ended the transcript').toHaveCount(0, { timeout: END_WAIT_MS });
      expect(await timerCleared(recorder, last), 'S1b: the recorder stopped').toBe(true);
      expect(await timersMade(recorder), 'S1b: no recorder started by the Stop').toBe(last + 1);
      const seqs = sends.filter((x) => x.room === cap.room).map((x) => x.seq);
      expect(sliceRunProblems(seqs, last + 1), `S1b: each slice sent once (${JSON.stringify(seqs)})`).toEqual([]);
      expect(unreadable, 'slice uploads with a body this test cannot read').toEqual([]);
    });

    test('S2. capture first, then join and leave the call: the meter keeps moving and the transcript text keeps arriving', async ({ baseURL }) => {
      test.setTimeout(1_050_000); // its steps at slow times, three phases (80 s and up to 110 s each for their answers), End (95 s), drain (165 s)
      await endOpenRooms('before S2');
      const a = await person(speaker(), userNamed(0), undefined, { limits: true, baseURL });
      const b = await person(speaker(), userNamed(1), undefined, { limits: true, baseURL });
      const sends = watchSlices(a);
      const { bar, cap } = await startCapture(a);
      // 80 s from when capture is running (its start-up does not eat the phase); the phase itself begins at the click.
      await a.waitForTimeout(PHASE_MS);
      await phase(sends, cap, cap.clickAt, Date.now(), 'S2 before the call');

      await join(a);
      await join(b);
      const inCallFrom = Date.now();
      await expectHearsRemote(b);
      await meterMoves(a, 'in the call');
      await a.waitForTimeout(Math.max(0, inCallFrom + PHASE_MS - Date.now()));
      await expect(a.getByTestId('call-status'), 'A is still in the call at the end of the phase').toHaveAttribute('data-status', 'in-call');
      const inCallTo = Date.now();
      await meterMoves(a, 'at the end of the call phase');

      // Leave before scoring the call phase: its audio is recorded already, and the wait for its answers then runs in
      // the last phase rather than in the call (B has no part in the last phase; staying would only spend engine minutes).
      await leaveCall(a);
      const afterFrom = Date.now();
      await leaveCall(b);
      await phase(sends, cap, inCallFrom, inCallTo, 'S2 in the call');
      await expect(bar).toBeVisible();
      await meterMoves(a, 'after leaving the call');
      await a.waitForTimeout(Math.max(0, afterFrom + PHASE_MS - Date.now()));
      const afterTo = Date.now();
      await meterMoves(a, 'at the end');
      expect(await liveNow(a, 'A', 'audio'), 'capture still holds a live microphone track').toBeGreaterThan(0);
      await phase(sends, cap, afterFrom, afterTo, 'S2 after leaving the call');
      // The phase proved the timer ticked through it; still set here, so End's clear below is End's own.
      expect(await timerCleared(a, cap.timersBefore), 'the recorder\'s slice timer is still set before End').toBe(false);
      await endAndCheckCleared(a, bar, cap.timersBefore);
      await expectCaptureDrained(sends, cap);
    });
  });
});
