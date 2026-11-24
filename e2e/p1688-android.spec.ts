/**
 * @file p1688-android.spec.ts
 * @description P1688 Decision Criteria 1 and 3 on a REAL Android phone in Chrome. OPT-IN and manual:
 *
 *   P1688_ANDROID=1 npx playwright test -c <config on port 5700> --project=chromium e2e/p1688-android.spec.ts
 *
 * Needs: the phone on USB, `adb forward tcp:9222 localabstract:chrome_devtools_remote`, `adb reverse tcp:5700 tcp:5700`,
 * a dev server on 5700 (an origin the storage bucket accepts), the phone unlocked with the screen on, and this Mac's
 * speakers on (a fixed script is spoken aloud so the phone's real microphone has something to hear).
 *
 * Person A is the PHONE (one new tab in the phone's default context; the founder's other tabs are never touched).
 * Person B is local headless Chromium with stand-in devices; the capture runs mute B right after joining (the Networks check does not).
 * The phone is never changed with adb (only read-only calls: getprop, dumpsys connectivity, wifi, activity and tethering, and ip addr). Passes never reach output (clean()).
 *
 * Networks (P1688_NETWORKS=1, with -g Networks): the phone on mobile data with its Wi-Fi off, this machine on Wi-Fi. The
 * founder turns the phone's Wi-Fi off; the test only reads which network each side uses.
 * Progress lines are appended to the file named by P1688_REPORT after every run.
 */
import { test, expect, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership } from './helpers/test-organization';
import { RUN, signIn } from './helpers/test-chat';
import { SCRIPT, lateAnswersExcused, words, wordErrors, wordsFound, within } from './helpers/p1688-proof';
import { CALL_COPY } from '../src/app/tree/calls/call-copy';

/** Diagnosis mode (P1688_ANDROID_DIAG=1): three separating runs instead of the full proof. */
const DIAG = process.env.P1688_ANDROID_DIAG === '1';
/**
 * Tab diagnosis (P1688_ANDROID_TABS=1): after Decision Criteria 1 failed only in later runs of one reused phone tab,
 * three capture-first cycles in one tab, then three each in a fresh tab. Every sample is kept; nothing stops early.
 */
const TABS = process.env.P1688_ANDROID_TABS === '1';
/** Two-networks check (P1688_NETWORKS=1): opt-in, because it needs the phone on mobile data. */
const NETWORKS = process.env.P1688_NETWORKS === '1';
/**
 * P1688_DIAG_ONE_CAMERA=phone or mac (Networks only): that side's camera alone, 30 s of one-way video, the signalling
 * summary, then a stop that is never a verdict (2026-11-23: does the phone's link stall when it sends video or receives
 * it?). Any other value stops the file before it starts.
 */
const ONE_CAMERA = process.env.P1688_DIAG_ONE_CAMERA ?? '';
if (ONE_CAMERA && ONE_CAMERA !== 'phone' && ONE_CAMERA !== 'mac') throw new Error('P1688_DIAG_ONE_CAMERA must be phone or mac');
const ON = process.env.P1688_ANDROID === '1' || DIAG || TABS || NETWORKS;
/** The Networks check alone (P1688_NETWORKS=1 without P1688_ANDROID=1): the full proof's runs stay skipped. */
const NETWORKS_ONLY = NETWORKS && process.env.P1688_ANDROID !== '1';
const DIAG_JSON = process.env.P1688_DIAG_JSON ?? '';
const REPORT = process.env.P1688_REPORT ?? '';
const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const ORIGIN = 'http://localhost:5700';
const CDP = 'http://127.0.0.1:9222';
const RUN_SECONDS = 180;

/** Strips anything that could be a pass or a URL from text about to be stored or printed. */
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

function writeToneWav(): string {
  const file = path.join(os.tmpdir(), 'p1688-steady-tone.wav');
  const rate = 48_000;
  const samples = rate * 4;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 0.6 * 32767), 44 + i * 2);
  fs.writeFileSync(file, buf);
  return file;
}
const TONE = ON ? writeToneWav() : '';

test.use({
  // Every click and fill gives up after 15 s with an error naming the step, instead of waiting until the 25-minute test
  // limit (call-first run 1 of 2026-11-18 hung with no trace).
  actionTimeout: 15_000,
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(TONE ? [`--use-file-for-fake-audio-capture=${TONE}`] : [])],
  },
});

/** One call-engine signalling message: page time, direction, protobuf field number of the message kind, byte length. */
interface SigMsg { t: number; d: 'out' | 'in'; f: number; n: number }
/** One timed request from the page: target name, page time sent, round trip in ms (-1 when it failed or took over 20 s, NaN while in flight). */
interface Beat { name: string; t: number; ms: number }
interface Probe { pcs: RTCPeerConnection[]; tracks: MediaStreamTrack[]; sig: SigMsg[]; sigOrigin: string; beats: Beat[]; stopBeats?: () => void; stopSends?: () => void; sends?: string[] }

/** Runs in each page before its own scripts: keeps the page's peer connections so real statistics can be read. */
function installProbe() {
  const probe: Probe = { pcs: [], tracks: [], sig: [], sigOrigin: '', beats: [] };
  (window as unknown as { __p1688: Probe }).__p1688 = probe;
  // The call engine's signalling socket: when each message went and came, and which kind it was (the first protobuf
  // field number), never its content. Tells a late server answer from a stalled link (2026-11-23, camera publish timeouts).
  const kind = (data: unknown): { f: number; n: number } | null => {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;
    if (!bytes || bytes.length === 0) return null;
    let tag = 0;
    for (let i = 0, shift = 0; i < Math.min(bytes.length, 5); i++, shift += 7) {
      tag |= (bytes[i]! & 0x7f) << shift;
      if (!(bytes[i]! & 0x80)) break;
    }
    return { f: tag >>> 3, n: bytes.length };
  };
  const OrigWs = window.WebSocket;
  class WrappedWs extends OrigWs {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      if (!/\/rtc(\/|\?|$)/.test(String(url))) return;
      // The call server's origin only (the URL's query carries an access token), for the timed requests below.
      try { probe.sigOrigin = new URL(String(url)).origin.replace(/^ws/, 'http'); } catch { /* unread */ }
      this.addEventListener('message', (e: MessageEvent) => {
        const k = kind(e.data);
        if (k && probe.sig.length < 5000) probe.sig.push({ t: performance.now(), d: 'in', ...k });
      });
      const send = this.send.bind(this);
      this.send = (data: string | ArrayBufferLike | Blob | ArrayBufferView) => {
        const k = kind(data);
        if (k && probe.sig.length < 5000) probe.sig.push({ t: performance.now(), d: 'out', ...k });
        send(data);
      };
    }
  }
  window.WebSocket = WrappedWs;
  const Orig = window.RTCPeerConnection;
  class Wrapped extends Orig {
    constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
      super(...args);
      probe.pcs.push(this);
    }
  }
  window.RTCPeerConnection = Wrapped;
}

test.describe('P1688 real Android phone (Decision Criteria 1 and 3)', () => {
  test.skip(!ON, 'opt-in: needs the founder\'s phone on USB (P1688_ANDROID=1)');
  test.describe.configure({ mode: 'serial', retries: 0, timeout: 1_500_000 });

  const users: TestUser[] = [];
  let orgId = '';
  let conv = '';
  let storageKey = '';
  let phone: Page | null = null;
  // True when the phone tab was one already open on the test address (opened for the test, not by this run).
  let phoneAdopted = false;
  /** One CDP connection to the phone for the whole run (TABS opens several tabs through it). */
  let cdpBrowser: Browser | null = null;
  let phoneCtx: BrowserContext | null = null;
  let localB: Page | null = null;
  const bContexts: BrowserContext[] = [];
  let speaker: ChildProcess | null = null;
  const stats = { passRequests: 0, pageBackendRequests: 0, usersCreated: 0, usersDeleted: 0, transcriptsStarted: 0, joins: 0, participantSeconds: 0 };
  const joinedAt = new Map<string, number>();
  const verdicts: string[] = [];
  /** Runs that voided once and were repeated: reported beside the verdicts, so a pass after a void is never a plain pass in the report. */
  const voidRepeats: string[] = [];
  const phoneErrors: string[] = [];
  const bPageErrors: string[] = []; // this machine's page, from its creation (sign-in and first load included)
  // Console warnings on both pages (the call engine logs at warning level), read only to explain a picture that never arrived.
  const phoneWarnings: string[] = [];
  const bPageWarnings: string[] = [];
  const captureLines: string[] = [];
  let permissionNote = '';

  // ---- progress file ----------------------------------------------------------------------------------------
  function progress(line: string) {
    console.log(`P1688 ANDROID ${line}`);
    if (REPORT) fs.appendFileSync(REPORT, `- ${line}\n`);
  }

  // ---- the Mac speaking the script ---------------------------------------------------------------------------
  const scriptFile = path.join(os.tmpdir(), 'p1688-android-script.txt');
  const sayErrFile = path.join(os.tmpdir(), 'p1688-android-say-errors.txt');
  function startSpeakingLoop() {
    stopSpeaking();
    fs.writeFileSync(scriptFile, SCRIPT);
    speaker = spawn('bash', ['-c', 'while true; do say -f "$P1688_SCRIPT"; done'], { detached: true, stdio: 'ignore', env: { ...process.env, P1688_SCRIPT: scriptFile } });
  }
  /** A steady 440 Hz tone from this Mac's speakers, looped with afplay (moderate volume), so silence in the room cannot flatten a reading. */
  function startToneLoop() {
    stopSpeaking();
    speaker = spawn('bash', ['-c', 'while true; do afplay -v 0.5 "$P1688_TONE"; done'], { detached: true, stdio: 'ignore', env: { ...process.env, P1688_TONE: TONE } });
  }
  /** The spoken script from this machine's speakers, looped until stopSpeaking(): speech, which phone noise suppression keeps. */
  function startSpeechLoop() {
    stopSpeaking();
    fs.writeFileSync(scriptFile, SCRIPT);
    // Stops at the first failed pass (no tight retry loop); its error goes to a file the progress line reads.
    fs.writeFileSync(sayErrFile, '');
    speaker = spawn('bash', ['-c', 'while say -f "$P1688_SCRIPT" 2>>"$P1688_SAY_ERR"; do :; done'], { detached: true, stdio: 'ignore', env: { ...process.env, P1688_SCRIPT: scriptFile, P1688_SAY_ERR: sayErrFile } });
  }
  function stopSpeaking() {
    if (speaker?.pid) {
      try { process.kill(-speaker.pid, 'SIGKILL'); } catch { /* already gone */ }
    }
    speaker = null;
  }
  function speakOnce(): Promise<void> {
    fs.writeFileSync(scriptFile, SCRIPT);
    return new Promise((resolve) => {
      const child = spawn('say', ['-f', scriptFile], { stdio: 'ignore' });
      child.on('exit', () => resolve());
      child.on('error', () => resolve());
    });
  }

  async function setSwitch(on: boolean) {
    const { error } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: on }).eq('id', conv);
    if (error) throw new Error(`setSwitch: ${error.message}`);
  }

  /**
   * An earlier attempt of THIS spec can leave its organisation, chat and two users behind when the network drops during
   * cleanup. Remove only what carries this spec's own names ("Android proof org ..." and "PhoneA/PhoneB ..." users).
   */
  async function sweepLeftovers() {
    // One request per step for all leftovers together (metered-services rule 1): a fixed count, not one per row.
    let orgs = 0;
    let usersGone = 0;
    let skipped = 0;
    try {
      const found = await supabaseAdmin.from('organization').select('id').like('name', 'Android proof org %');
      const orgIds = (found.data ?? []).map((o) => o.id as string);
      if (orgIds.length) {
        const members = await supabaseAdmin.from('membership').select('user_id').in('org_id', orgIds);
        const chats = await supabaseAdmin.from('chat_conversations').select('id').in('org_id', orgIds);
        // A failed read looks like an empty list; deleting the organisations then would lose the only link to their users.
        if (members.error || chats.error) {
          skipped = orgIds.length;
        } else {
          // The users are found before anything is deleted: once the organisations are gone, membership no longer leads to them.
          const memberIds = [...new Set((members.data ?? []).map((m) => m.user_id as string))];
          const profs = memberIds.length ? await supabaseAdmin.from('profiles').select('id, name').in('id', memberIds) : { data: [], error: null };
          if (profs.error) {
            skipped = orgIds.length;
            progress(`leftover sweep: the names of ${memberIds.length} user(s) could not be read, so nothing was removed`);
          } else {
            const ours = (profs.data ?? []).filter((x) => /^Phone[AB] /.test(String(x.name ?? ''))).map((x) => x.id as string);
            const chatIds = (chats.data ?? []).map((c) => c.id as string);
            // Each step must succeed before the next: a failed organisation delete keeps the membership that leads to the users.
            const steps: [string, () => PromiseLike<{ error: unknown }>][] = [
              ['switch', () => supabaseAdmin.from('chat_conversations').update({ calls_enabled: false }).in('id', chatIds)],
              ['rooms', () => supabaseAdmin.from('transcribe_rooms').delete().in('conversation_id', chatIds)],
              ['chats', () => supabaseAdmin.from('chat_conversations').delete().in('id', chatIds)],
              ['organisations', () => supabaseAdmin.from('organization').delete().in('id', orgIds)],
            ];
            let failedAt = '';
            for (const [name, run] of chatIds.length ? steps : steps.slice(3)) {
              if ((await run()).error) {
                failedAt = name;
                break;
              }
            }
            if (failedAt) {
              skipped = orgIds.length;
              progress(`leftover sweep: the ${failedAt} step failed, so it stopped there and kept the users`);
            } else {
              if (ours.length) usersGone = (await deleteTestUsers(ours)).deleted;
              orgs = orgIds.length;
            }
          }
        }
      }
    } catch (e) {
      progress(`leftover sweep stopped early: ${clean(String(e))}`);
    }
    progress(`leftover sweep: ${orgs} earlier organisation(s) of this spec removed, ${usersGone} user(s), ${skipped} skipped because a read failed`);
  }

  // ---- setup -------------------------------------------------------------------------------------------------
  test.beforeAll(async () => {
    if (!ON) return;
    if (DIAG && TABS) throw new Error('p1688-android: set P1688_ANDROID_DIAG or P1688_ANDROID_TABS, not both');
    if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
      throw new Error('p1688-android: VITE_SUPABASE_URL is not the TEST server; refusing to run');
    }
    // Each repetition runs in a fresh worker with fresh users and a fresh call: run once, as the budget counts it.
    if (test.info().repeatEachIndex > 0) throw new Error('p1688-android: run once; --repeat-each would repeat the metered phone proof');
    if (REPORT) fs.appendFileSync(REPORT, DIAG || TABS ? '\n### Android diagnosis: setup progress\n\n' : '\n## Android proof, amended Criteria 1 measurement (live progress, written by the spec after every run)\n\n');
    await sweepLeftovers();
    // Read-only look at the phone and the CDP endpoint before anything is created.
    const version = (await (await fetch(`${CDP}/json/version`)).json()) as { Browser?: string; 'Android-Package'?: string };
    if (!version['Android-Package']) throw new Error('p1688-android: the CDP endpoint is not an Android Chrome');
    const prop = (k: string) => execFileSync('adb', ['shell', 'getprop', k], { encoding: 'utf8' }).trim();
    progress(`device ${prop('ro.product.manufacturer')} ${prop('ro.product.model')}, Android ${prop('ro.build.version.release')}, ${version.Browser}`);
    progress(`script words ${words(SCRIPT).length}`);

    for (const label of ['A', 'B']) {
      users.push(await createTestUser({ name: `Phone${label} ${RUN}` }));
      stats.usersCreated += 1;
    }
    const org = await createTestOrganization({ name: `Android proof org ${RUN}` });
    orgId = org.id;
    for (const u of users) await createTestMembership(orgId, u.user.id);
    const existing = await supabaseAdmin.from('chat_conversations').select('id').eq('org_id', orgId).eq('kind', 'group').maybeSingle();
    if (existing.error) throw new Error(`group chat lookup: ${existing.error.message}`);
    if (existing.data) conv = existing.data.id;
    else {
      const made = await supabaseAdmin.from('chat_conversations').insert({ kind: 'group', org_id: orgId }).select('id').single();
      if (made.error || !made.data) throw new Error(`group chat insert: ${made.error?.message}`);
      conv = made.data.id;
    }
    await setSwitch(true);
    storageKey = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
  });

  test.afterAll(async () => {
    if (!ON) return;
    if (test.info().repeatEachIndex > 0) return; // a refused repeat set nothing up, and writes nothing into the report
    test.setTimeout(240_000);
    stopSpeaking();
    const failures: string[] = [];
    const step = async (name: string, fn: () => PromiseLike<{ error: { message: string } | null } | undefined>) => {
      try {
        const r = await fn();
        if (r && r.error) failures.push(name);
      } catch {
        failures.push(name);
      }
    };
    // The phone first: remove the test session from that origin and close ONLY the tab this run opened. A tab taken
    // over on the test address is left open, so the next run can take it over again.
    await step('phone session removed', async () => {
      if (phone && !phone.isClosed()) await within(10_000, 'removing the test session from the phone tab', phone.evaluate((k) => localStorage.removeItem(k), storageKey));
      return undefined;
    });
    await step('phone tab closed, or a taken-over one moved off the app', async () => {
      if (phone && !phone.isClosed()) {
        // Leaving the app loaded could keep a microphone open after a failed stop; a full navigation to a page with no
        // media (the app's not-found page) releases every camera and microphone track, and the tab stays on the address.
        // The upload queue asks "leave this page?" while chunks are pending (chunk-upload-queue.ts), and Playwright
        // answers an unhandled dialog with "stay", so accept it here; if the move still fails, close the tab instead.
        if (phoneAdopted) {
          const p = phone;
          p.once('dialog', (d) => { void d.accept().catch(() => undefined); });
          try {
            await within(20_000, 'moving the taken-over phone tab off the app', p.goto(`${ORIGIN}/p1688-idle`, { timeout: 15_000 }));
          } catch (e) {
            await p.close({ runBeforeUnload: false }).catch(() => undefined);
            throw e;
          }
        } else {
          await phone.close();
        }
      }
      return undefined;
    });
    for (const c of bContexts.splice(0)) await c.close().catch(() => undefined);
    if (conv) await step('switch off', () => setSwitch(false).then(() => ({ error: null })));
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
    progress(`traffic ${JSON.stringify({ ...stats, participantMinutes: Math.round((stats.participantSeconds / 60) * 100) / 100 })}`);
    // Distinct texts with their counts, so one repeated error cannot hide the rest (2026-11-23: five copies of the same
    // network error hid the error that failed the join).
    const distinct = [...phoneErrors.reduce((m, e) => m.set(e, (m.get(e) ?? 0) + 1), new Map<string, number>())].slice(0, 8);
    progress(`phone tab errors seen (sanitised, ${phoneErrors.length}): ${distinct.map(([e, n]) => `${n} x ${e}`).join(' | ')}`);
    if (failures.length) throw new Error(`p1688-android cleanup failed at: ${failures.join(', ')}`);
  });

  /** isVisible with a hard limit: on a frozen page the protocol request itself can hang, past any Playwright timeout. */
  const seenVisible = (p: Page, testId: string, ms = 5_000) => within(ms, `checking whether ${testId} is visible`, p.getByTestId(testId).isVisible());

  // ---- the two people ----------------------------------------------------------------------------------------
  async function openPhone(): Promise<Page> {
    if (phone && !phone.isClosed()) return phone;
    const a = users[0];
    const sa = await signIn(a);
    const { data } = await sa.client.auth.getSession();
    if (!data.session) throw new Error('no session for the phone user');
    const u = data.session.user;
    const value = JSON.stringify({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      expires_in: 3600,
      token_type: 'bearer',
      user: { id: u.id, email: u.email, created_at: u.created_at, app_metadata: u.app_metadata, user_metadata: u.user_metadata, aud: 'authenticated', role: 'authenticated' },
    });
    if (!cdpBrowser || !cdpBrowser.isConnected()) cdpBrowser = await chromium.connectOverCDP(CDP);
    phoneCtx = cdpBrowser.contexts()[0];
    if (!phoneCtx) throw new Error('the phone has no default browser context');
    progress(`phone: connected, existing tabs seen: ${phoneCtx.pages().length} (not touched)`);
    try {
      await phoneCtx.grantPermissions(['microphone', 'camera'], { origin: ORIGIN });
      permissionNote = 'granted over CDP (Browser.grantPermissions) for the test origin';
    } catch (e) {
      permissionNote = `CDP grant refused (${clean(String(e))}); founder tap needed`;
    }
    progress(`phone permission: ${permissionNote}`);
    const errorsFrom = phoneErrors.length; // a new tab is judged on its own errors only
    // Chrome 158 on Android keeps a tab opened over CDP off screen (2026-11-23: 0 animation frames a second in it,
    // with visibilityState still 'visible', and neither Page.bringToFront, Target.activateTarget nor /json/activate
    // brought it forward; the tab on screen drew about 60). So a tab already showing the test address is taken over
    // instead; the founder's own tabs are never on that address. Without one, a new tab is opened as before.
    const onTestAddress = phoneCtx.pages().find((p) => p.url().startsWith(`${ORIGIN}/`) || p.url() === ORIGIN);
    phoneAdopted = !!onTestAddress;
    const page = onTestAddress ?? (await phoneCtx.newPage());
    progress(`phone tab: ${phoneAdopted ? 'took over the tab already on the test address' : 'opened a new tab'}`);
    phone = page;
    // This tab is not one of the test's own fixture pages, so test.use's actionTimeout may not reach it: give every
    // action, navigation and wait on it a 15 s limit directly (the call-first hang of 2026-11-18 had none).
    page.setDefaultTimeout(15_000);
    page.on('console', (m) => {
      const text = clean(m.text());
      if (m.type() === 'error') phoneErrors.push(text);
      if (m.type() === 'warning') phoneWarnings.push(text);
      // Every capture line, whatever its level, for the diagnosis.
      if (/\[room-capture\]|\[transcribe\]|ML Upload/.test(text)) captureLines.push(`${m.type()}: ${text}`);
    });
    page.on('pageerror', (e) => { phoneErrors.push(`pageerror: ${clean(e.message)}`); });
    page.on('request', (r) => {
      if (r.url().includes('/functions/v1/call-pass')) stats.passRequests += 1;
      if (SUPABASE_URL && r.url().startsWith(SUPABASE_URL)) stats.pageBackendRequests += 1;
    });
    await page.addInitScript(installProbe); // this tab only, never the whole phone context
    await page.goto(`${ORIGIN}/tree/calls`, { timeout: 60_000 }); // a cold dev server can take longer than the 15 s default
    // The session goes into this ORIGIN's storage from this one tab, before the app starts, like setTestSession does.
    await within(30_000, 'writing the test session into the phone tab', page.evaluate(([k, v]) => localStorage.setItem(k, v), [storageKey, value]));
    await page.goto(`${ORIGIN}/tree/calls`, { timeout: 60_000 }); // a cold dev server can take longer than the 15 s default
    // Stop at once, before any 30 minutes of void runs, if the phone cannot reach the backend or the app.
    const unreachable = (why: string) => {
      progress(`STOPPED: the phone cannot reach the backend (${why}); no run was started`);
      throw new Error(`p1688-android: the phone cannot reach the backend (${why})`);
    };
    const reach = await within(30_000, 'the phone tab reaching the backend', page.evaluate(async ([url, key]) => {
      try {
        const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
        return { ok: res.ok, status: res.status };
      } catch (e) {
        return { ok: false, status: 0, error: String(e) };
      }
    }, [SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY ?? '']));
    if (!reach.ok) unreachable(`a direct request from the phone tab answered ${reach.status || 'nothing'}`);
    // A tab the phone does not draw takes no taps (Playwright waits for two animation frames before any click):
    // stop now with the remedy, not after a 15 s click timeout that names neither.
    const frames = await within(15_000, 'counting the phone tab\'s animation frames', page.evaluate(() => new Promise<number>((resolve) => {
      let n = 0;
      const t0 = performance.now();
      const tick = () => { n += 1; if (performance.now() - t0 < 1000) requestAnimationFrame(tick); else resolve(n); };
      requestAnimationFrame(tick);
      setTimeout(() => resolve(n), 2_000);
    })));
    // Measured 2026-11-23: an off-screen tab drew 0 frames in 1 s, the tab on screen about 60. Under 10 is not on screen.
    if (frames < 10) {
      progress(`STOPPED: the phone does not draw the test tab (${frames} animation frames in 1 s); open (or reload) ${ORIGIN} in Chrome on the phone, leave it in front and run again`);
      throw new Error(`p1688-android: the phone tab is not on screen; open ${ORIGIN} on the phone and run again`);
    }
    progress(`phone tab on screen: ${frames} animation frames in 1 s`);
    try {
      await expect(page.getByTestId('call-chat-id')).toBeVisible({ timeout: 45_000 });
    } catch {
      unreachable(`the signed-in page did not load; tab errors: ${phoneErrors.slice(errorsFrom, errorsFrom + 3).join(' | ')}`);
    }
    const tabErrors = phoneErrors.slice(errorsFrom);
    if (tabErrors.some((e) => /ERR_NAME_NOT_RESOLVED|Failed to fetch/i.test(e))) unreachable(`failed fetches in the tab: ${tabErrors.slice(0, 3).join(' | ')}`);
    progress('phone reachability: the backend answered from the phone tab and the signed-in page loaded with no failed fetches');
    if (permissionNote.startsWith('CDP grant refused')) {
      console.log('WAITING FOR THE FOUNDER: tap Allow on the phone');
      progress('WAITING FOR THE FOUNDER: tap Allow on the phone (up to 90 s)');
      await expect.poll(() => page.evaluate(async () => (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state), { timeout: 90_000 }).toBe('granted');
    }
    return page;
  }

  async function openB(browser: Browser): Promise<Page> {
    if (localB && !localB.isClosed()) return localB;
    const context = await browser.newContext({ baseURL: ORIGIN, permissions: ['microphone', 'camera'], viewport: { width: 1280, height: 800 } });
    bContexts.push(context);
    const page = await context.newPage();
    localB = page;
    page.on('console', (m) => {
      if (m.type() === 'error') bPageErrors.push(clean(m.text()));
      if (m.type() === 'warning') bPageWarnings.push(clean(m.text()));
    });
    page.on('pageerror', (e) => { bPageErrors.push(`pageerror: ${clean(e.message)}`); });
    await page.addInitScript(installProbe);
    page.on('request', (r) => {
      if (r.url().includes('/functions/v1/call-pass')) stats.passRequests += 1;
      if (SUPABASE_URL && r.url().startsWith(SUPABASE_URL)) stats.pageBackendRequests += 1;
    });
    await setTestSession(page, users[1].email);
    await page.goto('/tree/calls', { timeout: 60_000 });
    await expect(page.getByTestId('call-chat-id')).toBeVisible({ timeout: 30_000 });
    page.setDefaultTimeout(15_000); // set after the loads above (setTestSession navigates too): no later step on B waits without limit
    return page;
  }

  async function joinCall(p: Page, who: string) {
    const input = p.getByTestId('call-chat-id');
    if (await input.isEnabled()) await input.fill(conv);
    await p.getByTestId('call-join').click();
    await expect(p.getByTestId('call-status')).toHaveAttribute('data-status', 'in-call', { timeout: 60_000 });
    joinedAt.set(who, Date.now());
    stats.joins += 1;
  }

  async function leaveCall(p: Page, who: string) {
    const leave = p.getByTestId('call-leave');
    if (await seenVisible(p, 'call-leave').catch(() => false)) {
      await leave.click();
      await expect(p.getByTestId('call-status')).toHaveAttribute('data-status', 'idle', { timeout: 20_000 });
    }
    const at = joinedAt.get(who);
    if (at !== undefined) {
      joinedAt.delete(who);
      stats.participantSeconds += (Date.now() - at) / 1000;
    }
  }

  async function startTranscript(p: Page) {
    // The chat-id box exists only while the page is NOT in a call ({!active && <JoinForm/>} in CallProofPage). In the
    // call-first order capture starts during the call, so waiting for the box would never end: fill it only if shown.
    const input = p.getByTestId('call-chat-id');
    if ((await input.count()) > 0 && (await input.isEnabled())) await input.fill(conv);
    stats.transcriptsStarted += 1;
    await p.getByTestId('call-start-transcript').click();
    await expect(p.getByTestId('room-capture-bar')).toBeVisible({ timeout: 45_000 });
  }

  async function endTranscript(p: Page) {
    const end = p.getByTestId('room-capture-bar-end');
    if (await seenVisible(p, 'room-capture-bar-end').catch(() => false)) {
      await end.click();
      await expect(p.getByTestId('room-capture-bar')).toHaveCount(0, { timeout: 30_000 });
    }
  }

  /** What B's browser reports about the audio arriving from the phone (summed over its open connections). */
  const inboundAudioStats = (p: Page) => p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    // liveAudioLevel: the highest audioLevel actually reported by an inbound audio stream on a CONNECTED connection;
    // null when there is none (no connection, no inbound audio report, or no audioLevel field). Never a default 0.
    const out = { packetsReceived: 0, totalAudioEnergy: 0, audioLevel: 0, concealedSamples: 0, packetsLost: 0, totalSamplesReceived: 0, connectionStates: [] as string[], liveAudioLevel: null as number | null };
    for (const pc of pcs) {
      out.connectionStates.push(pc.connectionState);
      if (pc.connectionState === 'closed') continue;
      const report = await pc.getStats();
      for (const r of report.values()) {
        const s = r as Record<string, number | string | undefined>;
        if (s.type === 'inbound-rtp' && s.kind === 'audio') {
          out.packetsReceived += Number(s.packetsReceived ?? 0);
          out.totalAudioEnergy += Number(s.totalAudioEnergy ?? 0);
          out.audioLevel = Math.max(out.audioLevel, Number(s.audioLevel ?? 0));
          out.concealedSamples += Number(s.concealedSamples ?? 0);
          out.packetsLost += Number(s.packetsLost ?? 0);
          out.totalSamplesReceived += Number(s.totalSamplesReceived ?? 0);
          if (pc.connectionState === 'connected' && typeof s.audioLevel === 'number' && Number.isFinite(s.audioLevel)) {
            out.liveAudioLevel = Math.max(out.liveAudioLevel ?? 0, s.audioLevel);
          }
        }
      }
    }
    return out;
  });

  /**
   * The highest meter value over about 1.5 s (speech has pauses; a single instant can read zero). A read that fails
   * (element missing, attribute missing or empty, slower than 2 s) is UNREAD, never a zero: `max` is null when no read
   * in the window succeeded (amended Decision Criteria 1 measurement, 2026-11-18).
   */
  interface MeterRead { max: number | null; reads: number }
  async function meterBurst(p: Page): Promise<MeterRead> {
    let max = 0;
    let reads = 0;
    for (let i = 0; i < 10; i++) {
      if (i > 0) await p.waitForTimeout(150); // no wait after the last read: the window closes there
      const raw = await p.getByTestId('capture-level-meter').getAttribute('data-level', { timeout: 2_000 }).catch(() => null);
      const v = raw === null || raw.trim() === '' ? NaN : Number(raw);
      if (Number.isFinite(v)) {
        max = Math.max(max, v);
        reads += 1;
      }
    }
    return { max: reads > 0 ? max : null, reads };
  }

  /**
   * "The call side still receives sound": B's highest inbound audioLevel (0 to 1, linear) over the meter window is above
   * this floor (-60 dBFS). Fixed before the amended run; the S3 quiet window read 0.00003, speech read 0.35 to 0.58.
   */
  const CALL_SOUND_FLOOR = 0.001;
  /** A real 0 counts as "quiet" only when at least this many B readings returned a live audio level inside the meter window (B is read every 200 ms over about 1.5 s); fewer is "the call side could not be read". */
  const CALL_MIN_READS = 3;

  /** The meter and B's received level read TOGETHER, over the same window. callLevel is null when no B read succeeded. */
  async function meterWithCallSide(a: Page, b: Page): Promise<{ meter: MeterRead; callLevel: number | null; callReads: number }> {
    let done = false;
    let callLevel = 0;
    let callReads = 0;
    const side = (async () => {
      while (!done) {
        try {
          const s = await inboundAudioStats(b);
          if (done) break; // a reading that came back after the meter window closed is not "the same moment"
          if (s.liveAudioLevel !== null) {
            callLevel = Math.max(callLevel, s.liveAudioLevel);
            callReads += 1;
          }
          await b.waitForTimeout(200);
        } catch {
          if (done) break;
          await new Promise((r) => setTimeout(r, 200)); // a failed read is unread; try again within the window
        }
      }
    })();
    let meter: MeterRead;
    try {
      meter = await meterBurst(a);
    } finally {
      done = true;
      // Readings that finish after this point are discarded inside the loop; a hung read on B is not waited for past 5 s.
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([side, new Promise((r) => { timer = setTimeout(r, 5_000); })]);
      clearTimeout(timer);
    }
    return { meter, callLevel: callReads >= CALL_MIN_READS ? callLevel : null, callReads };
  }

  const visible = (p: Page) => within(15_000, 'reading whether the phone page is visible', p.evaluate(() => document.visibilityState === 'visible'));

  /**
   * The capture bar is gone only when 3 checks over about 1 s in total all SUCCEED and see it absent. A re-render is not "gone",
   * and a check that errors is unknown, never absence; but if all 3 error, the page is broken and this throws (FAIL).
   */
  async function captureBarGone(p: Page): Promise<boolean> {
    let errors = 0;
    for (let i = 0; i < 3; i++) {
      const seen = await seenVisible(p, 'room-capture-bar').then((v) => v, () => null);
      if (seen === true) return false;
      if (seen === null) errors += 1;
      if (i < 2) await p.waitForTimeout(500);
    }
    // Every check errored: the page itself cannot be read. Throw, so the run fails as it did before the amendment
    // ("a step threw"), instead of voiding on a broken page.
    if (errors === 3) throw new Error('the capture bar could not be checked (3 of 3 checks errored)');
    return errors === 0; // gone only when all 3 checks succeeded and saw it absent
  }

  const inboundEnergy = (p: Page) => within(15_000, "reading the second participant's call statistics", p.evaluate(async () => {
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

  // ---- reading the transcript --------------------------------------------------------------------------------
  /** Everything the capture of this chat has written since `sinceIso`: live transcript rows and chat messages. */
  /** Ids of every capture room this chat has had so far (null when the read failed). */
  async function roomIdsNow(): Promise<string[] | null> {
    const r = await supabaseAdmin.from('transcribe_rooms').select('id').eq('conversation_id', conv);
    return r.error ? null : (r.data ?? []).map((x) => x.id as string);
  }

  /**
   * Everything the capture of this chat has written since `sinceIso`: live transcript rows and chat messages. With
   * `priorRooms` (every Criteria 1 run and each Criteria 3 attempt pass the rooms listed before it), only rooms NOT in
   * that list count, with no time filter and no chat copy (chat
   * messages carry no room), so text from an earlier capture can never count for this one, whatever the clocks say.
   * Without it (the diagnosis modes), the original time-filtered read. Returns null when any read failed, so a failed poll is never mistaken for an empty transcript.
   */
  async function transcriptSince(sinceIso: string, priorRooms: string[] | null = null): Promise<{ text: string; rows: number; source: string } | null> {
    const all = await roomIdsNow();
    if (all === null) return null;
    const roomIds = priorRooms ? all.filter((id) => !priorRooms.includes(id)) : all;
    const parts: string[] = [];
    let rows = 0;
    const sources: string[] = [];
    if (roomIds.length) {
      let q = supabaseAdmin.from('transcribe_messages').select('text, created_at').in('room_id', roomIds);
      if (!priorRooms) q = q.gte('created_at', sinceIso);
      const m = await q.order('created_at');
      if (m.error) return null;
      if (m.data?.length) {
        parts.push(...m.data.map((r) => String(r.text)));
        rows += m.data.length;
        sources.push('transcribe_messages');
      }
    }
    if (priorRooms) return { text: parts.join(' '), rows, source: sources.join('+') || 'none' };
    const c = await supabaseAdmin.from('chat_messages').select('body, created_at').eq('conversation_id', conv).gte('created_at', sinceIso).order('created_at');
    if (c.error) return null;
    if (c.data?.length) {
      const bodies = c.data.map((r) => String(r.body ?? '')).filter(Boolean);
      parts.push(...bodies);
      rows += bodies.length;
      if (bodies.length) sources.push('chat_messages');
    }
    return { text: parts.join(' '), rows, source: sources.join('+') || 'none' };
  }

  /** Waits (up to 2 minutes after the capture ended) for text to appear and settle. A failed poll keeps the last good one. */
  async function readTranscript(sinceIso: string, priorRooms: string[] | null = null): Promise<{ text: string; rows: number; source: string; readable: boolean; failedPolls: number }> {
    const deadline = Date.now() + 120_000;
    let last = { text: '', rows: 0, source: 'none' };
    let stableSince = Date.now();
    let failedPolls = 0;
    while (Date.now() < deadline) {
      const now = await transcriptSince(sinceIso, priorRooms).catch(() => null);
      if (now === null) {
        failedPolls += 1;
        stableSince = Date.now(); // a failed poll saw nothing: it never counts toward "unchanged for 20 s"
      } else {
        if (now.text !== last.text) stableSince = Date.now();
        last = now;
        if (now.text && Date.now() - stableSince > 20_000) break;
      }
      await new Promise((r) => setTimeout(r, 5_000));
    }
    return { ...last, readable: last.text.length > 0, failedPolls };
  }

  async function scoreLine(label: string, sinceIso: string, priorRooms: string[] | null = null): Promise<{ line: string; readable: boolean; errors: number | null }> {
    const t = await readTranscript(sinceIso, priorRooms);
    const polls = t.failedPolls ? ` (${t.failedPolls} transcript poll(s) failed and were skipped)` : '';
    const where = priorRooms ? 'transcribe_messages of the run\'s own capture room' : 'transcribe_messages or chat_messages';
    const script = words(SCRIPT);
    if (!t.readable) return { line: `${label}: transcript NOT readable within 2 minutes of ending the capture (no rows in ${where})${polls}`, readable: false, errors: null };
    const heard = words(t.text);
    const found = wordsFound(script, heard);
    const errors = wordErrors(script, heard);
    return {
      line: `${label}: transcript readable from ${t.source} (${t.rows} rows, ${heard.length} words): ${found} of ${script.length} script words found (${Math.round((found / script.length) * 100)}%), word errors vs script ${errors}${polls}`,
      readable: true,
      errors,
    };
  }

  /** One order must be exactly 3 of 3 runs passing. A fail fails that order; a void (twice in a row) leaves it unmeasured; either way it did not pass. */
  function expectOrderPassed(order: Order) {
    expect(
      verdicts.filter((v) => v.startsWith(`${order} run `)),
      `${order}: the rule is 3 of 3 runs passing; a fail fails the order, a void leaves it unmeasured`,
    ).toEqual([`${order} run 1: pass`, `${order} run 2: pass`, `${order} run 3: pass`]);
    // A "void" verdict here means the order was not measured (twice void in a row), not that it failed.
  }

  // ---- one 3-minute run --------------------------------------------------------------------------------------
  type Order = 'capture-first' | 'call-first';
  interface RunResult { status: 'pass' | 'fail' | 'void'; minMeter: number | null; energyGrewEveryTime: boolean; detail: string; transcript: string }

  /**
   * Decision Criteria 1, "the meter moves throughout", as AMENDED by the founder on 2026-11-18 (spec, Decision Criteria;
   * decisions.md 2026-11-18). While the phone is in the call, a sample fails only when capture's meter reads a real 0
   * (at least one read succeeded, all of them 0) while B still receives sound from the phone over the same window
   * (CALL_SOUND_FLOOR). A real 0 with the call side quiet is recorded as "quiet", not a fail. A real 0 whose call side
   * could not be read fails (the stricter reading). A window where no meter read succeeded is "unread", never a 0: it
   * fails when the capture bar itself is gone, and otherwise makes the run VOID (an unread window cannot show the meter
   * moved, so the run can neither pass nor fail on it). With no call to compare against (before the call in
   * capture-first, after leaving it), a real 0 fails as pre-registered. Validity guards (agent additions, stricter than
   * the founder's wording): 3 quiet zeros in a row (3 sampled windows, about 10 to 15 s end to end) make the run VOID
   * (that long with the call side silent too means the spoken script did not reach the phone, so the run is not testing
   * capture), a real 0 with fewer
   * than CALL_MIN_READS successful B readings counts as "call side not read" (so fails), and a run whose meter never read above 0
   * in the call fails.
   */
  async function oneRun(browser: Browser, order: Order): Promise<RunResult> {
    const a = await openPhone();
    const b = await openB(browser);
    let minMeter = Infinity;
    let movedInCall = false;
    let energyOk = true;
    const quiet: string[] = [];
    const unread: string[] = [];
    let quietStreak = 0;
    /** Set when a sample makes the run VOID; checked by the caller right after each sample. */
    let voidReason: string | null = null;
    const meterOut = () => (minMeter === Infinity ? null : minMeter);
    const notes = () => `quiet zeros ${quiet.length}${quiet.length ? ` (${quiet.join(', ')})` : ''}, unread windows ${unread.length}${unread.length ? ` (${unread.join(', ')})` : ''}`;
    const fail = (detail: string): RunResult => ({ status: 'fail', minMeter: meterOut(), energyGrewEveryTime: energyOk, detail: `${detail}; ${notes()}`, transcript: '' });
    const voided = (detail: string): RunResult => ({ status: 'void', minMeter: meterOut(), energyGrewEveryTime: energyOk, detail: `${detail}; ${notes()}`, transcript: '' });
    /** A sample while the phone is in the call. Returns a failure detail, or null when the sample holds. */
    const inCallSample = async (label: string): Promise<string | null> => {
      const { meter, callLevel, callReads } = await meterWithCallSide(a, b);
      if (meter.max === null) {
        unread.push(`${label}, ${callReads} B readings`);
        if (await captureBarGone(a)) return `capture bar gone at ${label} (meter unread)`;
        voidReason = `the meter could not be read at ${label} (no read of 10 succeeded; the capture bar was not seen to be gone)`;
        return null;
      }
      minMeter = Math.min(minMeter, meter.max);
      if (meter.max > 0) {
        movedInCall = true;
        quietStreak = 0;
        return null;
      }
      if (callLevel === null) return `capture meter was 0 at ${label} (${meter.reads} of 10 reads) and B's received level could not be read (${callReads} of at least ${CALL_MIN_READS} readings succeeded)`;
      if (callLevel > CALL_SOUND_FLOOR) return `capture meter was 0 at ${label} (${meter.reads} of 10 reads) while B received level ${callLevel.toFixed(5)} from the phone`;
      quiet.push(`${label}, B level ${callLevel.toFixed(5)} over ${callReads} readings`);
      quietStreak += 1;
      if (quietStreak >= 3) voidReason = `3 quiet zeros in a row (3 samples) ending at ${label}: the call side was silent too, so the spoken script was not reaching the phone`;
      return null;
    };
    /** A sample with no call to compare against. */
    const noCallSample = async (label: string): Promise<string | null> => {
      const meter = await meterBurst(a);
      if (meter.max === null) {
        unread.push(label);
        if (await captureBarGone(a)) return `capture bar gone at ${label} (meter unread)`;
        voidReason = `the meter could not be read at ${label} (no read of 10 succeeded; the capture bar was not seen to be gone)`;
        return null;
      }
      minMeter = Math.min(minMeter, meter.max);
      return meter.max <= 0 ? `capture meter was 0 at ${label} (${meter.reads} of 10 reads; no call side to compare)` : null;
    };
    startSpeakingLoop();
    try {
      if (!(await visible(a))) return voided('the phone page was hidden at the start');
      if (order === 'capture-first') {
        await startTranscript(a);
        const f = await noCallSample('"start", before the call');
        if (f) return fail(f);
        if (voidReason) return voided(voidReason);
        await joinCall(a, 'A');
        await joinCall(b, 'B');
      } else {
        await joinCall(a, 'A');
        await joinCall(b, 'B');
      }
      await b.getByTestId('call-mute').click();
      // B reports no inbound audio until A's audio is subscribed: wait up to 15 s for a baseline, never take it as zero.
      const until = Date.now() + 15_000; // one budget, the first read included
      let e0 = await inboundEnergy(b);
      while (!Number.isFinite(e0)) {
        await b.waitForTimeout(Math.min(500, Math.max(0, until - Date.now())));
        if (Date.now() >= until) break; // no read starts after the budget
        e0 = await inboundEnergy(b);
      }
      if (!Number.isFinite(e0)) return fail('B had no inbound audio statistics with an energy counter 15 s after joining');
      await b.waitForTimeout(4_000);
      const e1 = await inboundEnergy(b);
      if (!(e1 > e0)) return fail(`B's inbound energy did not grow right after joining (${e0} to ${e1})`);
      if (order === 'call-first') {
        await startTranscript(a);
        const f = await inCallSample('"start", capture started during the call');
        if (f) return fail(f);
        if (voidReason) return voided(voidReason);
      }
      // 3 minutes: the meter (with B's received level) every 5 s, B's inbound energy every 15 s.
      let lastEnergy = await inboundEnergy(b);
      const t0 = Date.now();
      let tick = 0;
      while (Date.now() - t0 < RUN_SECONDS * 1000) {
        tick += 1;
        await a.waitForTimeout(3_500); // plus the 1.5 s burst: one sample about every 5 s
        const at = Math.round((Date.now() - t0) / 1000);
        if (!(await visible(a))) return voided(`the phone page was hidden at ${at} s`);
        const f = await inCallSample(`${at} s (sample ${tick})`);
        if (f) return fail(f);
        if (voidReason) return voided(voidReason);
        if (tick % 3 === 0) {
          const e = await inboundEnergy(b);
          if (!(e > lastEnergy)) {
            energyOk = false;
            return fail(`B's inbound energy from A did not grow at ${at} s (${lastEnergy} to ${e}, sample ${tick})`);
          }
          lastEnergy = e;
        }
      }
      // Guard, stricter than the amendment: a window in which the meter never once read above 0 did not "move".
      if (!movedInCall) return fail('capture meter never read above 0 during the call');
      if (order === 'capture-first') {
        await leaveCall(a, 'A');
        // 15 s more: capture still recording and the meter still moves
        for (let i = 0; i < 3; i++) {
          await a.waitForTimeout(3_500);
          if (!(await visible(a))) return voided('the phone page was hidden after the call left');
          if (await captureBarGone(a)) return fail(`capture bar gone ${i * 5 + 5} s after the call left`);
          const f = await noCallSample(`${i * 5 + 5} s after the call left`);
          if (f) return fail(f);
          if (voidReason) return voided(voidReason);
        }
        await endTranscript(a);
      } else {
        await endTranscript(a);
        const eb = await inboundEnergy(b);
        await b.waitForTimeout(15_000);
        const ec = await inboundEnergy(b);
        if (!(ec > eb)) {
          energyOk = false;
          return fail(`B's inbound energy stopped growing after the transcript ended (${eb} to ${ec})`);
        }
        await leaveCall(a, 'A');
      }
      return { status: 'pass', minMeter: meterOut(), energyGrewEveryTime: energyOk, detail: `no sample failed; ${notes()}`, transcript: '' };
    } catch (e) {
      // A step that could not even be performed is a failed run, with the reason; the pass is never in the text.
      return fail(`a step threw: ${clean(String(e))}`);
    } finally {
      stopSpeaking();
      // Always leave the phone page and B in a clean state for the next run.
      await endTranscript(a).catch(() => undefined);
      await leaveCall(a, 'A').catch(() => undefined);
      await leaveCall(b, 'B').catch(() => undefined);
    }
  }

  /** The rooms that exist before an attempt, so the attempt's transcript is read from its own capture room only. */
  async function roomsBeforeAttempt(order: Order, n: number): Promise<string[] | null> {
    const before = (await roomIdsNow().catch(() => null)) ?? (await roomIdsNow().catch(() => null)); // one retry
    if (before === null) progress(`${order}: STOPPED at run ${n}: the room list could not be read, so the run's transcript could not be isolated`);
    return before;
  }

  async function runOrder(browser: Browser, order: Order) {
    for (let n = 1; n <= 3; n++) {
      // Every attempt is scored only on transcript rows from capture rooms opened during it (agent addition: late text
      // from an earlier run's room, or the chat copy, which names no room, can never count for this run).
      let priorRooms = await roomsBeforeAttempt(order, n);
      if (priorRooms === null) {
        verdicts.push(`${order} run ${n}: void`);
        return;
      }
      let since = new Date().toISOString();
      let r = await oneRun(browser, order);
      if (r.status === 'void') {
        progress(`${order} run ${n}: VOID (${r.detail}); repeating once`);
        voidRepeats.push(`${order} run ${n}`);
        priorRooms = await roomsBeforeAttempt(order, n);
        if (priorRooms === null) {
          verdicts.push(`${order} run ${n}: void`);
          return;
        }
        since = new Date().toISOString();
        r = await oneRun(browser, order);
      }
      const t = await scoreLine(`${order} run ${n}`, since, priorRooms);
      // The share of script words found is reported but not gated, because the spec pre-registers no threshold
      // for it; only an empty transcript fails the run.
      if (r.status === 'pass' && !t.readable) {
        r = { ...r, status: 'fail', detail: `no transcript text within 2 minutes of ending the capture; ${r.detail}` };
      }
      const repeatNote = voidRepeats.includes(`${order} run ${n}`) ? ' (repeat after a void)' : '';
      progress(`${order} run ${n}${repeatNote}: ${r.status.toUpperCase()}, min meter ${r.minMeter === null ? 'none read' : r.minMeter.toFixed(3)}, energy grew at every sample: ${r.energyGrewEveryTime}, ${r.detail}. ${t.line}`);
      verdicts.push(`${order} run ${n}: ${r.status}`);
      if (r.status === 'fail') {
        progress(`${order}: STOPPED at run ${n} (the spec's stop rule); not retried`);
        return;
      }
      if (r.status === 'void') {
        progress(`${order}: STOPPED at run ${n}: VOID twice in a row, so the order is not measured (it does not pass)`);
        return;
      }
    }
  }

  // ---- diagnosis mode ----------------------------------------------------------------------------------------
  interface Sample {
    t: number;
    /** TABS only: during the call, or in the seconds after leaving it. */
    phase?: 'during' | 'after';
    /** meterMax1s is null when no read in the window succeeded: a failed read is never a zero. meterReads counts the reads that succeeded. */
    phone: { onLine: boolean | null; visibility: string | null; callStatus: string | null; meterInstant: number | null; meterMax1s: number | null; meterReads?: number };
    b: { packetsReceived: number; totalAudioEnergy: number; audioLevel: number; concealedSamples: number; packetsLost: number; totalSamplesReceived: number; connectionStates: string[] } | null;
  }

  async function takeSample(a: Page, b: Page, t: number, withMeter: boolean): Promise<Sample> {
    const phoneSide = await a.evaluate(() => ({ onLine: navigator.onLine, visibility: document.visibilityState })).catch(() => ({ onLine: null, visibility: null }));
    const callStatus = await a.getByTestId('call-status').getAttribute('data-status', { timeout: 2_000 }).catch(() => null);
    let meterInstant: number | null = null;
    let meterMax1s: number | null = null;
    if (withMeter) {
      const read = async () => Number(await a.getByTestId('capture-level-meter').getAttribute('data-level', { timeout: 1_000 }).catch(() => 'NaN'));
      const first = await read();
      meterInstant = Number.isFinite(first) ? first : null;
      let max = meterInstant ?? 0;
      let ok = meterInstant === null ? 0 : 1;
      for (let i = 0; i < 6; i++) {
        await a.waitForTimeout(160);
        const v = await read();
        if (Number.isFinite(v)) {
          max = Math.max(max, v);
          ok += 1;
        }
      }
      meterMax1s = ok > 0 ? max : null;
      const bStats = await inboundAudioStats(b).catch(() => null);
      return { t, phone: { ...phoneSide, callStatus, meterInstant, meterMax1s, meterReads: ok }, b: bStats };
    }
    const bStats = await inboundAudioStats(b).catch(() => null);
    return { t, phone: { ...phoneSide, callStatus, meterInstant, meterMax1s }, b: bStats };
  }

  /** Samples every 5 s for `seconds`; returns every sample. */
  async function sampleFor(a: Page, b: Page, seconds: number, withMeter: boolean, onSample?: (s: Sample) => void): Promise<Sample[]> {
    const samples: Sample[] = [];
    const t0 = Date.now();
    for (let t = 0; t <= seconds; t += 5) {
      const wait = t0 + t * 1000 - Date.now();
      if (wait > 0) await a.waitForTimeout(wait);
      const sample = await takeSample(a, b, Math.round((Date.now() - t0) / 1000), withMeter);
      samples.push(sample);
      onSample?.(sample); // lets a caller keep each sample as it is taken, so a later throw loses nothing
    }
    return samples;
  }

  function summarise(samples: Sample[], withMeter: boolean) {
    const n = samples.length;
    const inCall = samples.filter((s) => s.phone.callStatus === 'in-call').length;
    const reconnecting = samples.filter((s) => s.phone.callStatus === 'reconnecting').length;
    const offline = samples.filter((s) => s.phone.onLine === false).length;
    const hidden = samples.filter((s) => s.phone.visibility !== 'visible').length;
    let packetsGrew = 0;
    let energyGrew = 0;
    let firstFlatPackets: number | null = null;
    let firstFlatEnergy: number | null = null;
    for (let i = 1; i < n; i++) {
      const p = samples[i - 1].b;
      const c = samples[i].b;
      if (p && c && c.packetsReceived > p.packetsReceived) packetsGrew += 1;
      else if (firstFlatPackets === null) firstFlatPackets = samples[i].t;
      if (p && c && c.totalAudioEnergy > p.totalAudioEnergy) energyGrew += 1;
      else if (firstFlatEnergy === null) firstFlatEnergy = samples[i].t;
    }
    const meters = samples.map((s) => s.phone.meterMax1s).filter((v): v is number => v !== null);
    const meterInst = samples.map((s) => s.phone.meterInstant).filter((v): v is number => v !== null);
    const minMeter = withMeter && meters.length ? Math.min(...meters) : null;
    const minInstant = withMeter && meterInst.length ? Math.min(...meterInst) : null;
    return { n, intervals: n - 1, inCall, reconnecting, offline, hidden, packetsGrew, energyGrew, firstFlatPackets, firstFlatEnergy, minMeter, minInstant };
  }

  const diagResults: Record<string, unknown> = {};
  function writeDiagReport(name: string, title: string, summary: ReturnType<typeof summarise> | null, extra: string[]) {
    if (!REPORT) return;
    const lines: string[] = [`\n### ${name}: ${title}\n`];
    if (summary) {
      lines.push('| measure | value |', '|---|---|');
      lines.push(`| samples | ${summary.n} (every 5 s) |`);
      lines.push(`| samples with status in-call | ${summary.inCall} (reconnecting: ${summary.reconnecting}) |`);
      lines.push(`| intervals where B's packetsReceived grew | ${summary.packetsGrew} of ${summary.intervals} |`);
      lines.push(`| intervals where B's totalAudioEnergy grew | ${summary.energyGrew} of ${summary.intervals} |`);
      lines.push(`| first interval end with flat packets / flat energy (s) | ${summary.firstFlatPackets ?? 'none'} / ${summary.firstFlatEnergy ?? 'none'} |`);
      lines.push(`| phone navigator.onLine false / page not visible (samples) | ${summary.offline} / ${summary.hidden} |`);
      if (summary.minMeter !== null) lines.push(`| minimum capture meter (max over 1 s) / single read | ${summary.minMeter} / ${summary.minInstant} |`);
      lines.push('');
      lines.push(`What the samples show: of ${summary.n} samples the phone's call status was in-call in ${summary.inCall}; B's packets grew in ${summary.packetsGrew} of ${summary.intervals} intervals and its audio energy in ${summary.energyGrew}; first flat interval for packets: ${summary.firstFlatPackets === null ? 'none' : `ending at ${summary.firstFlatPackets} s`}, for energy: ${summary.firstFlatEnergy === null ? 'none' : `ending at ${summary.firstFlatEnergy} s`}.`);
    }
    lines.push(...extra);
    fs.appendFileSync(REPORT, `${lines.join('\n')}\n`);
  }

  const isConnectionLoss = (e: unknown) => /Target (page, context or browser )?has been closed|Target closed|Protocol error|connection closed|ECONNRESET|disconnected|has been closed/i.test(String(e));

  /** One diagnosis run; a lost phone connection is recorded as VOID, not as a result. */
  async function diagRun(name: string, title: string, body: () => Promise<{ summary: ReturnType<typeof summarise> | null; samples?: Sample[]; extra: string[] }>) {
    const startLines = captureLines.length;
    try {
      const r = await body();
      diagResults[name] = { title, summary: r.summary, samples: r.samples ?? [], captureLines: captureLines.slice(startLines) };
      writeDiagReport(name, title, r.summary, r.extra);
      progress(`${name}: ${title}: done`);
    } catch (e) {
      const void_ = isConnectionLoss(e);
      diagResults[name] = { title, error: clean(String(e)), void: void_, captureLines: captureLines.slice(startLines) };
      writeDiagReport(name, `${title} (${void_ ? 'VOID: the phone connection was lost' : 'ERROR'})`, null, [`The run stopped: ${clean(String(e))}`]);
      progress(`${name}: ${void_ ? 'VOID (phone connection lost)' : 'ERROR'}: ${clean(String(e))}`);
    } finally {
      stopSpeaking();
      const a = phone;
      if (a && !a.isClosed()) {
        await endTranscript(a).catch(() => undefined);
        await leaveCall(a, 'A').catch(() => undefined);
      }
      if (localB && !localB.isClosed()) await leaveCall(localB, 'B').catch(() => undefined);
    }
  }

  const captureLineBlock = (from: number) => {
    const lines = [...new Set(captureLines.slice(from))];
    return ['', `\`[room-capture]\` and related console lines from the phone tab (${lines.length} distinct):`, '', ...lines.slice(0, 30).map((l) => `- ${l}`), ...(lines.length > 30 ? [`- ... and ${lines.length - 30} more`] : [])];
  };

  test('DIAG: D1 call alone, D2 transcript alone, D3 transcript first then the call', async ({ browser }) => {
    test.skip(!DIAG || TABS, 'diagnosis mode only (P1688_ANDROID_DIAG=1, without P1688_ANDROID_TABS)');
    if (REPORT) fs.appendFileSync(REPORT, '\n## Android diagnosis\n');
    const a = await openPhone();
    const b = await openB(browser);

    await diagRun('D1', 'call alone, no transcript, 3 minutes, steady 440 Hz tone from the Mac', async () => {
      startToneLoop();
      await joinCall(a, 'A');
      await joinCall(b, 'B');
      await b.getByTestId('call-mute').click();
      const samples = await sampleFor(a, b, 180, false);
      return { summary: summarise(samples, false), samples, extra: [] };
    });

    await diagRun('D2', 'transcript alone, no call, 90 seconds, spoken script looping', async () => {
      const since = new Date().toISOString();
      const from = captureLines.length;
      startSpeakingLoop();
      await startTranscript(a);
      await a.waitForTimeout(90_000);
      stopSpeaking();
      const endClickedAt = Date.now();
      let endAnswered = false;
      let endSeconds: number | null = null;
      const end = a.getByTestId('room-capture-bar-end');
      if (await end.isVisible({ timeout: 1_000 }).catch(() => false)) {
        await end.click();
        endAnswered = await expect(a.getByTestId('room-capture-bar')).toHaveCount(0, { timeout: 30_000 }).then(() => true, () => false);
        endSeconds = Math.round((Date.now() - endClickedAt) / 1000);
      }
      const t = await readTranscript(since);
      const words111 = words(SCRIPT);
      const found = t.readable ? wordsFound(words111, words(t.text)) : 0;
      return {
        summary: null,
        extra: [
          '',
          '| measure | value |', '|---|---|',
          `| duration | 90 s |`,
          `| ending the capture answered (bar gone within 30 s) | ${endAnswered}${endSeconds === null ? ' (no end control visible)' : ` after ${endSeconds} s`} |`,
          `| transcript text readable within 2 minutes | ${t.readable ? `yes, ${t.rows} rows from ${t.source}, ${found} of ${words111.length} script words found` : 'no (no rows in transcribe_messages or chat_messages)'} |`,
          `| slice failures seen in the phone console | ${captureLines.slice(from).filter((l) => /slice \d+ failed/.test(l)).length} |`,
          ...captureLineBlock(from),
        ],
      };
    });

    await diagRun('D3', 'transcript first, then the call, 3 minutes together, steady 440 Hz tone', async () => {
      const from = captureLines.length;
      startToneLoop();
      await startTranscript(a);
      await joinCall(a, 'A');
      await joinCall(b, 'B');
      await b.getByTestId('call-mute').click();
      const samples = await sampleFor(a, b, 180, true);
      return { summary: summarise(samples, true), samples, extra: captureLineBlock(from) };
    });

    if (DIAG_JSON) fs.writeFileSync(DIAG_JSON, JSON.stringify(diagResults, null, 1));
    if (REPORT) fs.appendFileSync(REPORT, `\nAll samples (JSON): ${DIAG_JSON || '(not written)'}\n`);
  });

  /** Closes this run's phone tab (only that tab) and opens a new one in the same browser profile, signed in the same way. */
  async function freshPhone(): Promise<Page> {
    if (phone && !phone.isClosed()) await phone.close();
    phone = null;
    return openPhone();
  }

  test('TABS: three capture-first cycles in one reused tab, then three each in a new tab', async ({ browser }) => {
    test.skip(!TABS || DIAG, 'tab diagnosis only (P1688_ANDROID_TABS=1, without P1688_ANDROID_DIAG)');
    test.setTimeout(5_400_000);
    if (REPORT) fs.appendFileSync(REPORT, '\n## Android tab diagnosis (a "new tab" is a new tab in the same browser profile)\n');
    const b = await openB(browser);
    const plan: { name: string; arm: 'same tab' | 'new tab'; newTab: boolean }[] = [
      { name: 'S1', arm: 'same tab', newTab: false },
      { name: 'S2', arm: 'same tab', newTab: false },
      { name: 'S3', arm: 'same tab', newTab: false },
      { name: 'F1', arm: 'new tab', newTab: true },
      { name: 'F2', arm: 'new tab', newTab: true },
      { name: 'F3', arm: 'new tab', newTab: true },
    ];
    const checkpoint = () => { if (DIAG_JSON) fs.writeFileSync(DIAG_JSON, JSON.stringify(diagResults, null, 1)); };
    for (const step of plan) {
      await diagRun(step.name, `${step.arm}: capture first, then the call, 3 minutes, then 15 s after leaving; spoken script`, async () => {
        // Opening the tab is inside the step, so a failed open is recorded for this step and the next one still runs.
        const a = step.newTab ? await freshPhone() : await openPhone();
        const since = new Date().toISOString();
        const from = captureLines.length;
        startSpeakingLoop();
        await startTranscript(a);
        await joinCall(a, 'A');
        await joinCall(b, 'B');
        await b.getByTestId('call-mute').click();
        // Each sample is kept as it is taken, so a throw mid-window or later loses none of them.
        const live: Sample[] = [];
        diagResults[`${step.name}-samples-so-far`] = live;
        const keep = (phase: 'during' | 'after') => (x: Sample) => {
          live.push({ ...x, phase });
          checkpoint();
        };
        const during = (await sampleFor(a, b, 180, true, keep('during'))).map((x) => ({ ...x, phase: 'during' as const }));
        await leaveCall(a, 'A');
        const after = (await sampleFor(a, b, 15, true, keep('after'))).map((x) => ({ ...x, phase: 'after' as const }));
        stopSpeaking();
        await endTranscript(a);
        await leaveCall(b, 'B'); // B leaves before the transcript wait, so it spends no call minutes while the text settles
        const t = await readTranscript(since);
        const script = words(SCRIPT);
        const found = t.readable ? wordsFound(script, words(t.text)) : 0;
        // A zero is a successful read of 0. A window where no read succeeded is "unread", never a zero.
        const zeros = (xs: Sample[]) => xs.filter((x) => x.phone.meterMax1s === 0).map((x) => `${x.t} (${x.phone.meterReads ?? '?'} of 7 reads)`);
        const unread = (xs: Sample[]) => xs.filter((x) => x.phone.meterMax1s === null).map((x) => x.t);
        const sum = summarise(during, true);
        const zd = zeros(during);
        const ud = unread(during);
        const za = zeros(after);
        const ua = unread(after);
        progress(
          `${step.name} (${step.arm}): meter zero (max over about 1 s) in ${zd.length} of ${during.length} samples during the call${zd.length ? ` at ${zd.join(', ')} s` : ''}, unread in ${ud.length} of ${during.length}${ud.length ? ` at ${ud.join(', ')} s` : ''}; ` +
          `after leaving: zero in ${za.length} of ${after.length}${za.length ? ` at ${za.join(', ')} s` : ''}, unread in ${ua.length} of ${after.length}${ua.length ? ` at ${ua.join(', ')} s` : ''}; ` +
          `B's energy grew in ${sum.energyGrew} of ${sum.intervals} intervals; in call at ${sum.inCall} of ${sum.n} samples; ` +
          `transcript ${t.readable ? `${t.rows} rows, ${found} of ${script.length} script words` : 'NOT readable'}`,
        );
        return {
          summary: sum,
          samples: [...during, ...after],
          extra: [
            '',
            '| tab diagnosis | value |',
            '|---|---|',
            `| meter zero during the call (samples, at s) | ${zd.length} of ${during.length}${zd.length ? `: ${zd.join(', ')}` : ''} |`,
            `| meter unread during the call (no read succeeded in the window) | ${ud.length}${ud.length ? `: ${ud.join(', ')}` : ''} |`,
            `| after leaving (s since leaving): zero / unread | ${za.length} of ${after.length}${za.length ? ` (${za.join(', ')})` : ''} / ${ua.length} of ${after.length}${ua.length ? ` (${ua.join(', ')})` : ''} |`,
            `| transcript | ${t.readable ? `${t.rows} rows from ${t.source}, ${found} of ${script.length} script words` : 'not readable within 2 minutes'} |`,
            ...captureLineBlock(from),
          ],
        };
      });
      checkpoint();
    }
    if (REPORT) fs.appendFileSync(REPORT, `\nAll samples (JSON): ${DIAG_JSON || '(not written)'}\n`);
    // The diagnosis has no pass bar; it fails visibly only when a step could not be measured at all.
    const unmeasured = plan.map((p) => p.name).filter((n) => {
      const r = diagResults[n] as { error?: string } | undefined;
      return !r || r.error !== undefined;
    });
    expect(unmeasured, 'steps that recorded VOID or ERROR instead of a measurement').toEqual([]);
  });

  test('Order 1: capture first, 3 runs of 3 minutes', async ({ browser }) => {
    test.skip(DIAG || TABS || NETWORKS_ONLY, 'full proof only');
    await runOrder(browser, 'capture-first');
    expectOrderPassed('capture-first'); // a failing test stops the serial rest of the file
  });

  test('Order 2: call first, 3 runs of 3 minutes', async ({ browser }) => {
    test.skip(DIAG || TABS || NETWORKS_ONLY, 'full proof only');
    await runOrder(browser, 'call-first');
    expectOrderPassed('call-first');
  });

  test('Criteria 3: the same script once with a call on and once with it off, capture running both times', async ({ browser }) => {
    test.skip(DIAG || TABS || NETWORKS_ONLY, 'full proof only');
    const a = await openPhone();
    const b = await openB(browser);
    const readings: { which: 'ON' | 'OFF'; readable: boolean; errors: number | null; void?: boolean }[] = [];
    for (const callOn of [true, false]) {
      const since = new Date().toISOString();
      // Scored on this attempt's own capture room only; one retry, and no attempt at all if the list cannot be read.
      const priorRooms = (await roomIdsNow().catch(() => null)) ?? (await roomIdsNow().catch(() => null));
      if (priorRooms === null) {
        progress(`criteria 3 call ${callOn ? 'on' : 'off'}: NOT MEASURED (the room list could not be read before the attempt)`);
        readings.push({ which: callOn ? 'ON' : 'OFF', readable: false, errors: null });
        continue;
      }
      try {
        await startTranscript(a);
        if (callOn) {
          await joinCall(a, 'A');
          await joinCall(b, 'B');
          await b.getByTestId('call-mute').click();
        }
        if (!(await visible(a))) {
          progress(`criteria 3 call ${callOn ? 'on' : 'off'}: VOID (the phone page was hidden)`);
          readings.push({ which: callOn ? 'ON' : 'OFF', readable: false, errors: null, void: true });
          continue;
        }
        await a.waitForTimeout(2_000);
        await speakOnce();
        await a.waitForTimeout(8_000);
      } finally {
        stopSpeaking();
        await endTranscript(a).catch(() => undefined);
        await leaveCall(a, 'A').catch(() => undefined);
        await leaveCall(b, 'B').catch(() => undefined);
      }
      const score = await scoreLine(`criteria 3, call ${callOn ? 'ON' : 'OFF'}`, since, priorRooms);
      progress(score.line);
      readings.push({ which: callOn ? 'ON' : 'OFF', readable: score.readable, errors: score.errors });
    }
    const on = readings.find((r) => r.which === 'ON');
    const off = readings.find((r) => r.which === 'OFF');
    const shown = `call ON errors ${on?.errors ?? 'none'}${on?.void ? ' (void)' : ''}, call OFF errors ${off?.errors ?? 'none'}${off?.void ? ' (void)' : ''}`;
    const measured = !!on?.readable && !!off?.readable && on.errors !== null && off.errors !== null;
    // The spec's pre-registered numbers: call-off at most 15 and call-on at most call-off + 5. A worse score is a
    // finding, never a failure; only a missing measurement fails.
    if (!measured) progress(`criteria 3: NOT MEASURED (${shown})`);
    else if (off.errors! <= 15 && on.errors! <= off.errors! + 5) progress(`criteria 3: PASS (${shown})`);
    else progress(`criteria 3: FINDING for step two (${shown})`);
    expect(measured, 'criteria 3 was not measured: it needs a readable transcript with the call on and with it off').toBe(true);
  });

  test('Networks: the phone on mobile data and this machine on Wi-Fi hear and see each other', async ({ browser }) => {
    test.skip(!NETWORKS, 'needs the phone on mobile data: run with P1688_NETWORKS=1');
    test.setTimeout(6 * 60_000);
    // Which network each side uses, read only: dumpsys and ip on the phone; route, networksetup and ifconfig here.
    // `dumpsys wifi` prints over 4 MB on the Android 17 test phone, past Node's 1 MB default, so the read threw ENOBUFS
    // and the Wi-Fi state read as unread (2026-11-23). 64 MB leaves room for the larger dumps.
    const adbRead = (args: string[]) => execFileSync('adb', ['shell', ...args], { encoding: 'utf8', timeout: 15_000, maxBuffer: 64 * 1024 * 1024 });
    const phoneNet = (): { def: string; wifiOff: boolean | null } => {
      let def = 'unread';
      let wifiOff: boolean | null = null;
      try {
        const out = adbRead(['dumpsys', 'connectivity']);
        const id = /Active default network: (\d+)/.exec(out)?.[1];
        def = id ? (new RegExp(`NetworkAgentInfo\\{network\\{${id}\\}[^\\n]*?ni\\{([A-Z]+)`).exec(out)?.[1] ?? 'unknown') : 'none';
      } catch { /* stays unread */ }
      try {
        const w = /Wi-Fi is (enabled|disabled)/.exec(adbRead(['dumpsys', 'wifi']))?.[1];
        wifiOff = w ? w === 'disabled' : null;
      } catch { /* stays null */ }
      return { def, wifiOff };
    };
    let macWifiPort = '';
    const macNet = (): string => {
      try {
        const iface = /interface: (\S+)/.exec(execFileSync('route', ['-n', 'get', 'default'], { encoding: 'utf8', timeout: 10_000 }))?.[1] ?? '';
        const ports = execFileSync('networksetup', ['-listallhardwareports'], { encoding: 'utf8', timeout: 10_000 });
        macWifiPort = /Hardware Port: Wi-Fi\nDevice: (\S+)/.exec(ports)?.[1] ?? '';
        return iface && iface === macWifiPort ? 'WIFI' : `not Wi-Fi (${iface || 'no default route'})`;
      } catch {
        return 'unread';
      }
    };
    const phoneTop = (): string => {
      try {
        const lines = adbRead(['dumpsys', 'activity', 'activities']).split('\n');
        // The resumed activity first; the focused app only when no resumed line exists.
        const line = lines.find((l) => /(topResumedActivity|\bResumedActivity)[:=]/.test(l)) ?? lines.find((l) => /mFocusedApp=/.test(l)) ?? '';
        return /\b(com\.[a-z0-9_.]+)\//i.exec(line)?.[1] ?? 'unread';
      } catch {
        return 'unread';
      }
    };
    /** Interfaces the phone is sharing its connection on (its hotspot, USB or Bluetooth tethering); null when unread. */
    const phoneTethered = (): string[] | null => {
      try {
        const out = adbRead(['dumpsys', 'tethering']);
        const section = out.split(/\n\s*Tether state:\s*\n/)[1];
        // No such heading: a format this test does not know, so unread rather than "nothing shared".
        if (section === undefined) return null;
        const state = section.split(/\n\s*\n|\n\s*\d{4}-\d\d-\d\dT/)[0] ?? '';
        return [...state.matchAll(/^\s*(\S+) - TetheredState/gm)].map((m) => m[1] ?? '');
      } catch {
        return null;
      }
    };
    type Net = { phone: { def: string; wifiOff: boolean | null }; mac: string };
    /** This machine's default gateway: a move to another access point (the phone's hotspot among them) changes it. */
    const macGateway = (): string => {
      try {
        return /gateway: (\S+)/.exec(execFileSync('route', ['-n', 'get', 'default'], { encoding: 'utf8', timeout: 10_000 }))?.[1] ?? '';
      } catch {
        return '';
      }
    };
    const netOk = (n: Net) => n.phone.def === 'MOBILE' && n.phone.wifiOff === true && n.mac === 'WIFI';
    const netLine = (n: Net) => `phone default ${n.phone.def}, phone Wi-Fi ${n.phone.wifiOff === null ? 'unread' : n.phone.wifiOff ? 'off' : 'on'}, this machine ${n.mac}`;
    // Address -> interface name on each device, to tie the call's own path to a network (not just the default route).
    // Canonical form, so the same IPv6 address written with or without zero compression still matches.
    const norm = (a: string) => {
      const x = a.toLowerCase().replace(/%.*$/, '').replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1');
      if (!x.includes(':')) return x;
      try {
        const c = new URL(`http://[${x}]/`).hostname.replace(/^\[|\]$/g, '');
        // An IPv4-mapped address in either spelling becomes the IPv4 address it carries.
        const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(c);
        if (mapped?.[1] && mapped[2]) {
          const hi = parseInt(mapped[1], 16);
          const lo = parseInt(mapped[2], 16);
          return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
        }
        return c;
      } catch {
        return x;
      }
    };
    const phoneIfaces = (): Map<string, string> => {
      const m = new Map<string, string>();
      try {
        for (const line of adbRead(['ip', '-o', 'addr']).split('\n')) {
          const f = /^\d+:\s+(\S+)\s+inet6?\s+([0-9a-fA-F:.]+)\//.exec(line);
          if (f?.[1] && f[2]) m.set(norm(f[2]), f[1]);
        }
      } catch { /* empty map: path unread */ }
      return m;
    };
    const macIfaces = (): Map<string, string> => {
      const m = new Map<string, string>();
      try {
        let cur = '';
        for (const line of execFileSync('ifconfig', [], { encoding: 'utf8', timeout: 10_000 }).split('\n')) {
          const h = /^(\S+?):\s/.exec(line);
          if (h?.[1]) cur = h[1];
          const a = /^\s+inet6?\s+([0-9a-fA-F:.]+)/.exec(line);
          if (a?.[1] && cur) m.set(norm(a[1]), cur);
        }
      } catch { /* empty map: path unread */ }
      return m;
    };
    /** Which phone network an interface belongs to. */
    const phoneKind = (iface: string) => /^(rmnet|ccmni|v4-rmnet|v4-ccmni|clat|seth|pdp|wwan|ccinet)/.test(iface) ? 'MOBILE'
      : /^(wlan|swlan|p2p)/.test(iface) ? 'WIFI'
      : /^(rndis|ncm|usb|bt-pan|eth)/.test(iface) ? 'TETHER' : 'unknown';
    const before: Net = { phone: phoneNet(), mac: macNet() };
    progress(`networks before: ${netLine(before)}`);
    if (!netOk(before)) {
      progress('networks: NOT MEASURED (the phone must be on mobile data with its Wi-Fi off, this machine on Wi-Fi)');
      expect(false, `networks not set: ${netLine(before)}; turn the phone's Wi-Fi off`).toBe(true);
      return;
    }
    // This machine's Wi-Fi must not be the phone's own hotspot, or both would share the phone's mobile data.
    const gatewayBefore = macGateway();
    const tethered = phoneTethered();
    progress(`networks: the phone shares its connection on: ${tethered === null ? 'unread' : tethered.join(', ') || 'nothing'}`);
    if (tethered === null || tethered.some((i) => /^(wlan|swlan|ap|softap)/.test(i))) {
      progress('networks: NOT MEASURED (the phone\'s hotspot is on or unread, so this machine\'s Wi-Fi could be the phone\'s mobile data)');
      expect(false, `phone hotspot on or unread: ${String(tethered)}`).toBe(true);
      return;
    }
    let vol = 'unread';
    try { vol = execFileSync('osascript', ['-e', 'get volume settings'], { encoding: 'utf8', timeout: 10_000 }).trim(); } catch { /* stays unread */ }
    progress(`networks: this machine's sound output: ${vol}`);
    if (!/output volume:([1-9]\d*)/.test(vol) || /output muted:true/.test(vol)) {
      progress('networks: NOT MEASURED (this machine\'s speakers are muted, at 0 or unread, so the phone has nothing to hear)');
      expect(false, `speakers not usable: ${vol}`).toBe(true);
      return;
    }
    let a: Page | null = null;
    let b: Page | null = null;
    const phoneErrorsFrom = phoneErrors.length;
    const bErrorsFrom = bPageErrors.length;
    const remoteVideo = (p: Page) => p.locator('[data-testid="call-tile"][data-local="false"]').first().getByTestId('call-video');
    /** The other person's tile as the person sees it: picture width, frames the element showed (not dropped), whether it plays. */
    const tile = (p: Page) => within(10_000, 'reading the other person\'s video', remoteVideo(p).evaluate((v: HTMLVideoElement) => ({
      t: performance.timeOrigin + performance.now(),
      width: v.videoWidth,
      shown: v.getVideoPlaybackQuality().totalVideoFrames - v.getVideoPlaybackQuality().droppedVideoFrames,
      playing: !v.paused && !v.ended,
    })));
    /**
     * An inbound counter (audio energy or video frames decoded) summed over open connections, with the statistics
     * report's own timestamp, so a rate uses the interval the browser measured over, not when the reply reached the
     * test. NaN when there is no such report.
     */
    const counterAt = (p: Page, kind: 'audio' | 'video') => within(15_000, `reading inbound ${kind} statistics`, p.evaluate(async (k) => {
      const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
      let total = 0;
      let seen = false;
      let t = Number.NaN;
      let badTime = false; // any contributing report without a usable timestamp voids the read
      for (const pc of pcs) {
        if (pc.connectionState === 'closed') continue;
        for (const r of (await pc.getStats()).values()) {
          const s = r as { type: string; kind?: string; timestamp?: number; totalAudioEnergy?: number; framesDecoded?: number };
          if (s.type !== 'inbound-rtp' || s.kind !== k) continue;
          seen = true;
          const n = k === 'audio' ? s.totalAudioEnergy : s.framesDecoded;
          total += typeof n === 'number' && Number.isFinite(n) ? n : Number.NaN;
          if (typeof s.timestamp !== 'number' || !Number.isFinite(s.timestamp)) badTime = true;
          else t = Number.isNaN(t) ? s.timestamp : Math.max(t, s.timestamp);
        }
      }
      return { v: seen ? total : Number.NaN, t: seen && !badTime ? t : Number.NaN };
    }, kind));
    /**
     * Received audio samples and how many of them the decoder had to make up for lost packets, leaving out the
     * near-silent ones (LiveKit sends nothing in a speech pause, so filler there is not loss), and the packets
     * received and lost (a run of lost packets fades to near-silence and so is missing from the first count; a speech
     * pause sends no packets and so is not loss). Summed over open connections; NaN when a report lacks a field.
     */
    const concealAt = (p: Page) => within(15_000, 'reading inbound audio concealment', p.evaluate(async () => {
      const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
      let made = 0;
      let all = 0;
      let total = 0;
      let got = 0;
      let lost = 0;
      let seen = false;
      for (const pc of pcs) {
        if (pc.connectionState === 'closed') continue;
        for (const r of (await pc.getStats()).values()) {
          const s = r as { type: string; kind?: string; concealedSamples?: number; silentConcealedSamples?: number; totalSamplesReceived?: number; packetsReceived?: number; packetsLost?: number };
          if (s.type !== 'inbound-rtp' || s.kind !== 'audio') continue;
          seen = true;
          const ok = [s.concealedSamples, s.silentConcealedSamples, s.totalSamplesReceived, s.packetsReceived, s.packetsLost].every((n) => typeof n === 'number' && Number.isFinite(n));
          made += ok ? s.concealedSamples! - s.silentConcealedSamples! : Number.NaN;
          all += ok ? s.concealedSamples! : Number.NaN;
          total += ok ? s.totalSamplesReceived! : Number.NaN;
          got += ok ? s.packetsReceived! : Number.NaN;
          lost += ok ? s.packetsLost! : Number.NaN;
        }
      }
      return seen ? { made, all, total, got, lost } : { made: Number.NaN, all: Number.NaN, total: Number.NaN, got: Number.NaN, lost: Number.NaN };
    }));
    /** Seconds of received video the browser counted as frozen, summed over open connections; NaN when unreported. */
    const frozenAt = (p: Page) => within(15_000, 'reading inbound video freezes', p.evaluate(async () => {
      const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
      let total = 0;
      let seen = false;
      for (const pc of pcs) {
        if (pc.connectionState === 'closed') continue;
        for (const r of (await pc.getStats()).values()) {
          const s = r as { type: string; kind?: string; totalFreezesDuration?: number };
          if (s.type !== 'inbound-rtp' || s.kind !== 'video') continue;
          seen = true;
          total += typeof s.totalFreezesDuration === 'number' && Number.isFinite(s.totalFreezesDuration) ? s.totalFreezesDuration : Number.NaN;
        }
      }
      return seen ? total : Number.NaN;
    }));
    /** The selected pair's local candidate on every transport of every open connection (type 'none' when one has none). */
    const pairs = (p: Page) => within(15_000, 'reading the selected candidate pairs', p.evaluate(async () => {
      const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
      const out: { id: string; type: string; address: string; related: string; protocol: string; remote: string }[] = [];
      for (const pc of pcs) {
        if (pc.connectionState === 'closed') continue;
        const report = await pc.getStats();
        const all = [...report.values()] as Array<Record<string, unknown>>;
        const transports = all.filter((r) => r.type === 'transport');
        if (transports.length === 0) out.push({ id: 'none', type: 'none', address: '', related: '', protocol: '', remote: '' });
        for (const transport of transports) {
          const pair = transport.selectedCandidatePairId ? (report.get(transport.selectedCandidatePairId as string) as Record<string, unknown> | undefined) : undefined;
          const local = pair ? (report.get(pair.localCandidateId as string) as Record<string, unknown> | undefined) : undefined;
          const remote = pair ? (report.get(pair.remoteCandidateId as string) as Record<string, unknown> | undefined) : undefined;
          if (!local) {
            out.push({ id: 'none', type: 'none', address: '', related: '', protocol: '', remote: '' });
            continue;
          }
          out.push({
            id: `${String(pair?.localCandidateId)}>${String(pair?.remoteCandidateId)}`,
            type: String(local.candidateType ?? 'unknown'),
            address: String(local.address ?? ''),
            related: String(local.relatedAddress ?? ''),
            protocol: String(local.protocol ?? ''),
            remote: String(remote?.address ?? ''),
          });
        }
      }
      return out;
    }));
    // Sound the app could not start counts as not heard: tap the app's own "turn on sound" once if it is shown.
    const soundBlocked = async (p: Page, tap: boolean) => {
      if (tap && (await p.getByTestId('call-start-audio').count())) await p.getByTestId('call-start-audio').click({ timeout: 15_000 }).catch(() => undefined);
      if (tap) await p.waitForTimeout(1_000);
      return (await p.getByTestId('call-sound-blocked').count()) > 0;
    };
    /** The other person's picture shrunk to 16 x 16 grey levels: blank if all near black, frozen if two reads are identical. */
    const picture = (p: Page) => within(10_000, 'reading the other person\'s picture', remoteVideo(p).evaluate((v: HTMLVideoElement) => {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 16;
      const g = c.getContext('2d', { willReadFrequently: true });
      if (!g || !v.videoWidth) return [] as number[];
      g.drawImage(v, 0, 0, 16, 16);
      const d = g.getImageData(0, 0, 16, 16).data;
      const out: number[] = [];
      for (let i = 0; i < d.length; i += 4) out.push(Math.round(((d[i] ?? 0) + (d[i + 1] ?? 0) + (d[i + 2] ?? 0)) / 3));
      return out;
    })).catch(() => [] as number[]);
    const mean = (xs: number[]) => (xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : 0);
    const changed = (x: number[], y: number[]) => x.length === y.length && x.length > 0 && x.some((v, i) => v !== y[i]);
    // The call's own audio elements (appended to the page by call-join.ts): at least one with a stream, playing, audible.
    const audioPlaying = (p: Page) => within(10_000, 'reading the call\'s audio elements', p.evaluate(() =>
      [...document.querySelectorAll('audio')].some((el) => !!el.srcObject && !el.paused && !el.ended && !el.muted && el.volume > 0)));
    let verdict = 'NOT MEASURED (the call did not get as far as measuring)';
    let passed = false;
    try {
      a = await openPhone();
      b = await openB(browser);
      const pa = a;
      const pb = b;
      // Console and page errors on both sides during the call (decisions.md 2026-11-17 [process], point 2).
      const topJoin = phoneTop();
      await joinCall(pa, 'A');
      await joinCall(pb, 'B');
      const warnFrom = { phone: phoneWarnings.length, mac: bPageWarnings.length };
      // Each page's own clock just before the cameras, for the signalling summary below.
      const clockOf = (p: Page) => within(5_000, 'reading the page clock', p.evaluate(() => performance.now())).catch(() => Number.NaN);
      // Timed requests from each page, once a second, to the call server and to our test server: tells a stall of the
      // whole link from a stall of the call server's connection only. Origins only; answers are opaque (no-cors).
      // A diagnosis adds a control outside both servers (an empty 204 answer), to tell the call server's path from the whole link.
      const startBeats = (p: Page, control: boolean) => within(5_000, 'starting the timed requests', p.evaluate((withControl: boolean) => {
        const probe = (window as unknown as { __p1688: Probe }).__p1688;
        const ours = performance.getEntriesByType('resource').map((e) => e.name).find((u) => /\/(rest|auth)\/v1\//.test(u));
        const targets: [string, string][] = [];
        if (probe.sigOrigin) targets.push(['call server', `${probe.sigOrigin}/`]);
        if (ours) targets.push(['test server', `${new URL(ours).origin}/`]);
        if (withControl) targets.push(['control', 'https://www.google.com/generate_204']);
        let n = 0;
        const open = new Set<AbortController>();
        const id = setInterval(() => {
          n += 1;
          if (n > 90) { clearInterval(id); return; }
          for (const [name, base] of targets) {
            const beat: Beat = { name, t: performance.now(), ms: Number.NaN };
            probe.beats.push(beat);
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 20_000);
            open.add(ac);
            fetch(`${base}?p1688beat=${n}`, { mode: 'no-cors', cache: 'no-store', signal: ac.signal })
              .then(() => { beat.ms = performance.now() - beat.t; })
              .catch(() => { beat.ms = -1; })
              .finally(() => { clearTimeout(timer); open.delete(ac); });
          }
        }, 1_000);
        // Stopped once the summary is read, so no timed request runs during the measured parts.
        probe.stopBeats = () => {
          clearInterval(id);
          open.forEach((ac) => ac.abort());
        };
        return targets.map(([name]) => name).join(' and ') || 'nothing (no origin read)';
      }, control)).catch((e: unknown) => `not started (${clean(String(e)).slice(0, 80)})`);
      const beatTargets = { phone: await startBeats(pa, !!ONE_CAMERA), mac: await startBeats(pb, !!ONE_CAMERA) };
      // A diagnosis first measures 15 s of the audio-only call, as the baseline for the same requests.
      let baseline = '';
      if (ONE_CAMERA) {
        const baseAt = await clockOf(pa);
        await pa.waitForTimeout(15_000);
        baseline = await within(5_000, 'reading the baseline requests', pa.evaluate((from: number) => {
          const beats = (window as unknown as { __p1688: Probe }).__p1688.beats.filter((b) => b.t >= from);
          return [...new Set(beats.map((b) => b.name))].map((name) => {
            const ok = beats.filter((b) => b.name === name && b.ms >= 0).map((b) => b.ms).sort((x, y) => x - y);
            const bad = beats.filter((b) => b.name === name && (b.ms < 0 || b.ms > 2_000)).length;
            return `${name} ${ok.length} answered, median ${ok.length ? Math.round(ok[Math.floor(ok.length / 2)]!) : '-'} ms, max ${ok.length ? Math.round(ok[ok.length - 1]!) : '-'} ms, slow or failed ${bad}`;
          }).join('; ') || 'none';
        }, Number.isFinite(baseAt) ? baseAt : 0)).then(clean).catch((e: unknown) => `unread (${clean(String(e)).slice(0, 80)})`);
        progress(`networks: phone, 15 s of the audio-only call before the camera: ${Number.isFinite(baseAt) ? baseline : 'unread (the page clock was not read)'}`);
      }
      const camAt = { phone: await clockOf(pa), mac: await clockOf(pb) };
      /** Signalling since the camera press: how long the server took to confirm the camera (add_track 4 to track_published 6),
       *  the longest silence from the server, and its ping answers (ping_req 16 to pong_resp 20). Kinds and times only. */
      const sigLine = (p: Page, since: number) => within(10_000, 'reading the signalling times', p.evaluate((from: number) => {
        const sig = (window as unknown as { __p1688: Probe }).__p1688.sig.filter((m) => m.t >= from);
        const now = performance.now();
        const ms = (x: number) => `${Math.round(x)} ms`;
        const add = sig.find((m) => m.d === 'out' && m.f === 4);
        const published = add ? sig.find((m) => m.d === 'in' && m.f === 6 && m.t >= add.t) : undefined;
        const ins = sig.filter((m) => m.d === 'in').map((m) => m.t);
        let gap = 0;
        for (let i = 0, prev = from; i <= ins.length; prev = ins[i] ?? prev, i++) gap = Math.max(gap, (ins[i] ?? now) - prev);
        // The engine sends both ping kinds together; pair ping_req with pong_resp (else the older ping with pong). Each
        // ping pairs with the first answer before the next ping of its kind; a ping with none counts as unanswered.
        const [pingF, pongF] = sig.some((m) => m.d === 'out' && m.f === 16) ? [16, 20] : [14, 18];
        const rtts: string[] = [];
        const pings = sig.filter((m) => m.d === 'out' && m.f === pingF);
        pings.forEach((out, i) => {
          const next = pings[i + 1]?.t ?? Number.POSITIVE_INFINITY;
          const back = sig.find((m) => m.d === 'in' && m.f === pongF && m.t >= out.t && m.t < next);
          rtts.push(back ? ms(back.t - out.t) : 'unanswered');
        });
        const kinds = [...new Set(sig.filter((m) => m.d === 'in').map((m) => m.f))].sort((x, y) => x - y).join(',');
        // Server silences over 2 s, as start (seconds after the press) and length.
        const silences: string[] = [];
        for (let i = 0, prev = from; i <= ins.length; prev = ins[i] ?? prev, i++) {
          const end = ins[i] ?? now;
          if (end - prev > 2_000) silences.push(`${((prev - from) / 1000).toFixed(1)} s for ${((end - prev) / 1000).toFixed(1)} s`);
        }
        // Timed requests per target: how many, how many slow (over 2 s) or failed, and when the slow ones started.
        const beats = (window as unknown as { __p1688: Probe }).__p1688.beats.filter((b) => b.t >= from);
        const beatLine = [...new Set(beats.map((b) => b.name))].map((name) => {
          const mine = beats.filter((b) => b.name === name);
          const ok = mine.filter((b) => b.ms >= 0).map((b) => b.ms).sort((x, y) => x - y);
          // Failed, slower than 2 s, or still waiting after 2 s when read.
          const bad = mine.filter((b) => b.ms < 0 || b.ms > 2_000 || (Number.isNaN(b.ms) && now - b.t > 2_000));
          const median = ok.length ? `${Math.round(ok[Math.floor(ok.length / 2)]!)} ms` : 'none';
          return `${name} ${mine.length} sent, median ${median}, slow or failed ${bad.length}${bad.length ? ` (from ${bad.slice(0, 6).map((b) => `${((b.t - from) / 1000).toFixed(1)} s`).join(', ')})` : ''}`;
        }).join('; ') || 'none';
        return `camera request sent ${add ? `${ms(add.t - from)} after the press` : 'never'}, confirmed ${published && add ? `after ${ms(published.t - add.t)}` : 'never'}; longest silence from the server ${ms(gap)}; ping answers ${rtts.length ? rtts.join(', ') : 'none'}; server message kinds ${kinds || 'none'} (${ins.length} messages over ${ms(now - from)}); server silences over 2 s: ${silences.join(', ') || 'none'}; timed requests: ${beatLine}`;
      }, since)).catch((e: unknown) => `unread (${clean(String(e)).slice(0, 80)})`);
      const sigOf = (p: Page, since: number) => (Number.isFinite(since) ? sigLine(p, since) : Promise.resolve('unread (the page clock before the cameras was not read)'));
      const oneCamera = ONE_CAMERA;
      // A diagnosis also samples the sending page's video every 2 s from just before the press: kbit/s sent, picture
      // size, frame rate, what limits the quality, round trip, the browser's outgoing estimate and the path in use.
      const sendStatsStart = (p: Page) => within(5_000, 'starting the send samples', p.evaluate(() => {
        const probe = (window as unknown as { __p1688: Probe }).__p1688;
        probe.sends = [];
        const t0 = performance.now();
        let last = { bytes: 0, t: t0 };
        let n = 0;
        let busy = false;
        const id = setInterval(() => {
          n += 1;
          if (n > 45) { clearInterval(id); return; }
          // One read at a time: a read slower than 2 s skips the next tick instead of overlapping it.
          if (busy) return;
          busy = true;
          void Promise.all(probe.pcs.filter((pc) => pc.connectionState !== 'closed').map((pc) => pc.getStats())).then((reports) => {
            let bytes = 0; let w = 0; let fps = 0; let lim = ''; let rtt = -1; let avail = -1; let path = '';
            for (const r of reports) {
              const all: Record<string, unknown>[] = [];
              r.forEach((v: Record<string, unknown>) => all.push(v));
              const byId = new Map(all.map((v) => [v.id as string, v]));
              const videoOut = all.filter((v) => v.type === 'outbound-rtp' && v.kind === 'video');
              // Path and estimate only from the connection that is sending video (the publisher).
              if (!videoOut.length) continue;
              for (const v of videoOut) {
                bytes += Number(v.bytesSent ?? 0);
                w = Math.max(w, Number(v.frameWidth ?? 0));
                fps = Math.max(fps, Number(v.framesPerSecond ?? 0));
                if (v.qualityLimitationReason && v.qualityLimitationReason !== 'none') lim = String(v.qualityLimitationReason);
              }
              const transport = all.find((v) => v.type === 'transport' && v.selectedCandidatePairId);
              const pair = transport ? byId.get(transport.selectedCandidatePairId as string) : undefined;
              const local = pair ? byId.get(pair.localCandidateId as string) : undefined;
              if (pair) { rtt = Number(pair.currentRoundTripTime ?? -1); avail = Number(pair.availableOutgoingBitrate ?? -1); }
              if (local) path = `${String(local.candidateType)}/${String(local.protocol)}${local.relayProtocol ? `/${String(local.relayProtocol)}` : ''}`;
            }
            const now = performance.now();
            const kbps = last.bytes && bytes >= last.bytes ? Math.round(((bytes - last.bytes) * 8) / (now - last.t)) : 0;
            last = { bytes, t: now };
            probe.sends?.push(`${((now - t0) / 1000).toFixed(0)}s ${kbps}k ${w}w ${Math.round(fps)}fps${lim ? ` ${lim}` : ''} rtt${rtt < 0 ? '?' : Math.round(rtt * 1000)} est${avail < 0 ? '?' : Math.round(avail / 1000)}k ${path || '-'}`);
          }).catch(() => undefined).finally(() => { busy = false; });
        }, 2_000);
        probe.stopSends = () => clearInterval(id);
      })).catch(() => undefined);
      const sendStatsRead = (p: Page) => within(5_000, 'reading the send samples', p.evaluate(() => ((window as unknown as { __p1688: Probe }).__p1688.sends ?? []).join('; ')))
        .then(clean).catch((e: unknown) => `unread (${clean(String(e)).slice(0, 80)})`);
      const sender = oneCamera === 'phone' ? pa : pb;
      if (oneCamera) await sendStatsStart(sender);
      if (oneCamera !== 'mac') await pa.getByTestId('call-camera').click();
      if (oneCamera !== 'phone') await pb.getByTestId('call-camera').click();
      // When a picture never arrives, say which side and what its page shows before stopping (2026-11-23: two runs on
      // mobile data stopped here with nothing to tell the phone's camera from the phone's receiving apart).
      const callState = (p: Page) => within(10_000, 'reading the call page state', p.evaluate(() => {
        const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
        const remote = document.querySelectorAll('[data-testid="call-tile"][data-local="false"]').length;
        const local = document.querySelectorAll('[data-testid="call-tile"][data-local="true"]').length;
        const cam = document.querySelector('[data-testid="call-camera"]') as HTMLButtonElement | null;
        const alerts = [...document.querySelectorAll('[role="alert"]')].map((e) => (e.textContent ?? '').slice(0, 80));
        const conns = pcs.map((pc) => `${pc.connectionState}/${pc.iceConnectionState}`);
        return `tiles ${local} own + ${remote} other; camera button ${cam ? (cam.disabled ? 'busy' : 'ready') : 'absent'}; alerts [${alerts.join(' | ')}]; connections [${conns.join(', ')}]`;
      })).then(clean).catch((e: unknown) => `unread (${clean(String(e)).slice(0, 80)})`);
      // Every incoming video stream on each page, and which one the other person's tile shows: tells a dark picture
      // from a second, empty camera publication (a dropped camera request the server published late).
      const videoIn = (p: Page) => within(10_000, 'reading the incoming video streams', p.evaluate(async () => {
        const shown = new Set([...document.querySelectorAll('[data-testid="call-tile"][data-local="false"] video')]
          .map((v) => ((v as HTMLVideoElement).srcObject as MediaStream | null)?.getVideoTracks()[0]?.id).filter(Boolean));
        const rows: string[] = [];
        for (const pc of (window as unknown as { __p1688: Probe }).__p1688.pcs.filter((x) => x.connectionState !== 'closed')) {
          const stats = await pc.getStats();
          stats.forEach((v: Record<string, unknown>) => {
            if (v.type === 'inbound-rtp' && v.kind === 'video') {
              rows.push(`${Number(v.framesDecoded ?? 0)} frames ${Number(v.frameWidth ?? 0)} px${shown.has(String(v.trackIdentifier)) ? ' (in the tile)' : ''}`);
            }
          });
        }
        // The other person's picture as drawn: its mean and its brightest pixel, to tell a dark scene from no picture.
      const tileVideo = document.querySelector('[data-testid="call-tile"][data-local="false"] video') as HTMLVideoElement | null;
      let drawn = 'no tile video';
      if (tileVideo && tileVideo.videoWidth > 0) {
        const c = document.createElement('canvas'); c.width = 32; c.height = 32;
        const g = c.getContext('2d');
        if (!g) drawn = 'tile picture unread (no 2d context)';
        else {
          g.drawImage(tileVideo, 0, 0, 32, 32);
          const d = g.getImageData(0, 0, 32, 32).data;
          let sum = 0; let max = 0;
          for (let i = 0; i < d.length; i += 4) { const y = (d[i]! + d[i + 1]! + d[i + 2]!) / 3; sum += y; max = Math.max(max, y); }
          drawn = `tile picture mean ${(sum / 1024).toFixed(1)}, brightest ${Math.round(max)}`;
        }
      }
      return `${rows.length} incoming: ${rows.join(', ') || 'none'}; tiles show ${shown.size} video; ${drawn}`;
      })).then(clean).catch((e: unknown) => `unread (${clean(String(e)).slice(0, 80)})`);
      // What each page sends: the track on every video sender (state, and its own picture), and the encoder's layers.
      const videoOut = (p: Page) => within(15_000, 'reading the outgoing video', p.evaluate(async () => {
        const rows: string[] = [];
        for (const pc of (window as unknown as { __p1688: Probe }).__p1688.pcs.filter((x) => x.connectionState !== 'closed')) {
          for (const sender of pc.getSenders()) {
            const t = sender.track;
            if (!t || t.kind !== 'video') continue;
            const v = document.createElement('video');
            v.muted = true; v.playsInline = true; v.srcObject = new MediaStream([t]);
            document.body.appendChild(v);
            let grey = 'unread';
            try {
              // play() can stay pending on a busy phone: give it 2 s, then read whatever frame there is.
              await Promise.race([v.play().catch(() => undefined), new Promise((r) => setTimeout(r, 2_000))]);
              await new Promise((r) => setTimeout(r, 1_000));
              const c = document.createElement('canvas'); c.width = 32; c.height = 32;
              const g = c.getContext('2d');
              if (g && v.videoWidth > 0) {
                g.drawImage(v, 0, 0, 32, 32);
                const d = g.getImageData(0, 0, 32, 32).data;
                let sum = 0; for (let i = 0; i < d.length; i += 4) sum += (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
                grey = String(Math.round(sum / 1024));
              }
            } finally {
              v.srcObject = null;
              v.remove();
            }
            const set = t.getSettings();
            rows.push(`track ${t.readyState}, enabled ${t.enabled}, muted ${t.muted}, ${set.width ?? 0}x${set.height ?? 0}, its own picture grey ${grey}`);
          }
          const stats = await pc.getStats();
          stats.forEach((v: Record<string, unknown>) => {
            if (v.type === 'outbound-rtp' && v.kind === 'video') rows.push(`layer ${String(v.rid ?? '-')}: ${Number(v.framesEncoded ?? 0)} encoded ${Number(v.frameWidth ?? 0)} px, limited by ${String(v.qualityLimitationReason ?? '?')}, active ${String(v.active ?? '?')}`);
            if (v.type === 'media-source' && v.kind === 'video') rows.push(`source ${Number(v.frames ?? 0)} frames ${Number(v.width ?? 0)} px`);
          });
        }
        return rows.join('; ') || 'nothing sent';
      })).then(clean).catch((e: unknown) => `unread (${clean(String(e)).slice(0, 80)})`);
      // The brightest pixel of what a page's camera sends, read from the sending track itself (160 x 120). A camera facing a
      // dark scene (a room at night, a phone lying face down) sends a picture the other side cannot tell from none.
      const sourceBrightest = (p: Page) => within(15_000, 'reading the brightness of what the camera sends', p.evaluate(async () => {
        let best: number | null = null;
        let unread = false;
        for (const pc of (window as unknown as { __p1688: Probe }).__p1688.pcs.filter((x) => x.connectionState !== 'closed')) {
          for (const sender of pc.getSenders()) {
            const t = sender.track;
            if (!t || t.kind !== 'video' || t.readyState !== 'live') continue;
            const v = document.createElement('video');
            v.muted = true; v.playsInline = true; v.srcObject = new MediaStream([t]);
            document.body.appendChild(v);
            try {
              await Promise.race([v.play().catch(() => undefined), new Promise((r) => setTimeout(r, 2_000))]);
              await new Promise((r) => setTimeout(r, 1_000));
              const c = document.createElement('canvas'); c.width = 160; c.height = 120;
              const g = c.getContext('2d');
              if (!g || v.videoWidth === 0) { unread = true; continue; } // nothing drawn: unread, never dark
              g.drawImage(v, 0, 0, 160, 120);
              const d = g.getImageData(0, 0, 160, 120).data;
              let max = 0; for (let i = 0; i < d.length; i += 4) max = Math.max(max, (d[i]! + d[i + 1]! + d[i + 2]!) / 3);
              best = Math.max(best ?? 0, Math.round(max));
            } finally {
              v.srcObject = null;
              v.remove();
            }
          }
        }
        // Any live camera that could not be read makes the whole reading unread: a dark one must not stand for it.
        return unread ? null : best;
      })).catch(() => null);
      // With one camera, only the other side waits for a picture.
      const watchers = ([[pa, 'phone'], [pb, 'this machine']] as const).filter(([, who]) => !oneCamera || (oneCamera === 'phone' ? who === 'this machine' : who === 'phone'));
      for (const [p, who] of watchers) {
        try {
          await expect.poll(() => tile(p).then((t) => t.width).catch(() => 0), { timeout: 30_000 }).toBeGreaterThan(0);
        } catch (e) {
          const warns = (xs: string[], from: number) => xs.slice(from).slice(-5).join(' | ') || 'none';
          if (oneCamera) progress(`networks: ${oneCamera === 'phone' ? 'the phone' : 'this machine'} sending, every 2 s from the press: ${await sendStatsRead(sender)}`);
          progress(`networks: no picture of the other person on ${who} within 30 s; phone: ${await callState(pa)}; this machine: ${await callState(pb)}; warnings since the cameras: phone ${warns(phoneWarnings, warnFrom.phone)}; this machine ${warns(bPageWarnings, warnFrom.mac)}`);
          progress(`networks: signalling since the cameras (timed requests to: phone ${beatTargets.phone}, this machine ${beatTargets.mac}), phone: ${await sigOf(pa, camAt.phone)}; this machine: ${await sigOf(pb, camAt.mac)}`);
          progress(`networks: video in, phone ${await videoIn(pa)}; this machine ${await videoIn(pb)}`);
          progress(`networks: video out, phone ${await videoOut(pa)}; this machine ${await videoOut(pb)}`);
          for (const p of [pa, pb]) {
            await within(5_000, 'stopping the timed requests', p.evaluate(() => { const probe = (window as unknown as { __p1688: Probe }).__p1688; probe.stopBeats?.(); probe.stopSends?.(); })).catch(() => undefined);
          }
          throw e;
        }
      }
      // A diagnosis watches 30 s of video in one direction before reading, so a stall that starts after the first picture shows.
      if (oneCamera) {
        await pa.waitForTimeout(30_000);
        progress(`networks: ${oneCamera === 'phone' ? 'the phone' : 'this machine'} sending, every 2 s from the press: ${await sendStatsRead(sender)}`);
        progress(`networks: after 30 s of one-way video; phone: ${await callState(pa)}; this machine: ${await callState(pb)}; picture width on the receiving side ${await within(10_000, 'reading the picture width', tile(oneCamera === 'phone' ? pb : pa)).then((t) => t.width).catch(() => 'unread')}`);
      }
      progress(`networks: signalling since the cameras (timed requests to: phone ${beatTargets.phone}, this machine ${beatTargets.mac}), phone: ${await sigOf(pa, camAt.phone)}; this machine: ${await sigOf(pb, camAt.mac)}`);
      for (const [p, who] of [[pa, 'phone'], [pb, 'this machine']] as const) {
        await within(5_000, 'stopping the timed requests', p.evaluate(() => { const probe = (window as unknown as { __p1688: Probe }).__p1688; probe.stopBeats?.(); probe.stopSends?.(); }))
          .catch((e: unknown) => progress(`networks: the timed requests on ${who} could not be stopped (${clean(String(e)).slice(0, 80)}); they end by themselves within 110 s`));
      }
      if (oneCamera) throw new Error(`diagnosis with ${oneCamera === 'phone' ? 'the phone\'s' : 'this machine\'s'} camera only: the picture arrived; not a measurement`);
      const blockedBefore = { phone: await soundBlocked(pa, true), mac: await soundBlocked(pb, true) };
      // Every connection (publisher and subscriber) must have picked its path before the start read, or a path still being
      // negotiated would read as a changed path. Up to 20 s; whatever is read then is used.
      const settled = (c: { id: string }[] | null) => !!c && c.length > 0 && c.every((x) => x.id !== 'none');
      for (const p of [pa, pb]) await expect.poll(() => pairs(p).then(settled).catch(() => false), { timeout: 20_000 }).toBe(true).catch(() => undefined);
      const candsStart = { phone: await pairs(pa).catch(() => null), mac: await pairs(pb).catch(() => null) };
      // Every count below carries its statistics report's own timestamp (tiles: the page's clock at the read), so each
      // rate uses the interval the browser measured over, never time spent reading the other page or the devices.
            // Part 1, 12 s: both see each other, and the phone hears B's stand-in microphone (a tone).
      const topStart = phoneTop();
      // The phone tab's longest gap between animation frames from here to the end of part 2: Chrome stops drawing when it
      // leaves the screen, so a brief switch to another app between the foreground reads shows here.
      await within(10_000, 'starting the phone frame-gap watch', pa.evaluate(() => {
        const w = window as unknown as { __p1688gap?: { last: number; max: number; stop: boolean } };
        const g = { last: performance.now(), max: 0, stop: false };
        w.__p1688gap = g;
        const tick = () => {
          const n = performance.now();
          g.max = Math.max(g.max, n - g.last);
          g.last = n;
          if (!g.stop) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }));
      const t0 = Date.now();
      const pic0 = { a: await picture(pa), b: await picture(pb) };
      const f0 = { a: await counterAt(pa, 'video'), b: await counterAt(pb, 'video') };
      const z0 = { a: await frozenAt(pa), b: await frozenAt(pb) };
      const s0 = { a: await tile(pa), b: await tile(pb) };
      const ea0 = await counterAt(pa, 'audio');
      const ca0 = await concealAt(pa);
      // Sound is read every 3 s: a call that passes a burst and then drops the sound fails a 3 s part.
      await pa.waitForTimeout(Math.max(0, 3_000 - (Date.now() - t0)));
      const ea3 = await counterAt(pa, 'audio');
      const ca3 = await concealAt(pa);
      await pa.waitForTimeout(Math.max(0, 6_000 - (Date.now() - t0)));
      // Frames at the half-way mark, before the device reads: the picture must move in each half, not in one burst.
      const fm = { a: await counterAt(pa, 'video'), b: await counterAt(pb, 'video') };
      const eam = await counterAt(pa, 'audio');
      const cam = await concealAt(pa);
      const sm = { a: await tile(pa), b: await tile(pb) };
      const candsMid = { phone: await pairs(pa).catch(() => null), mac: await pairs(pb).catch(() => null) };
      const picMid = { a: await picture(pa), b: await picture(pb) };
      const mid: Net = { phone: phoneNet(), mac: macNet() };
      const topMid = phoneTop();
      const ifaces = { phone: phoneIfaces(), mac: macIfaces() };
      // What each camera sends, read inside part 1 (both sides at once, about 3 s, running while part 1 goes on);
      // read again after the call.
      const brightPart1 = Promise.all([sourceBrightest(pa), sourceBrightest(pb)]);
      await pa.waitForTimeout(Math.max(0, 9_000 - (Date.now() - t0)));
      const ea9 = await counterAt(pa, 'audio');
      const ca9 = await concealAt(pa);
      // Bounded so part 1 still ends at 12 s: a reading that does not finish in time is unread, never dark.
      const left = 12_000 - (Date.now() - t0) - 300;
      const [brightPhone1, brightMac1] = await Promise.race([
        brightPart1,
        new Promise<[null, null]>((r) => setTimeout(() => r([null, null]), Math.max(0, left))),
      ]);
      await pa.waitForTimeout(Math.max(0, 12_000 - (Date.now() - t0)));
      const f1 = { a: await counterAt(pa, 'video'), b: await counterAt(pb, 'video') };
      const s1 = { a: await tile(pa), b: await tile(pb) };
      const ea1 = await counterAt(pa, 'audio');
      const ca1 = await concealAt(pa);
      const pic1 = { a: await picture(pa), b: await picture(pb) };
      // A freeze is added to the browser's total only when the next frame arrives: one more second must show new frames
      // (a freeze still going fails here), and the totals are read after it (a freeze that ended in it is counted).
      await pa.waitForTimeout(1_000);
      const sTail = { a: await tile(pa), b: await tile(pb) };
      const fTail = { a: await counterAt(pa, 'video'), b: await counterAt(pb, 'video') };
      const z1 = { a: await frozenAt(pa), b: await frozenAt(pb) };
      const seeMs = Date.now() - t0;
      // The phone's playback is judged in part 1, while B's sound is the thing it plays (B is muted in part 2).
      const phonePlayingPart1 = await audioPlaying(pa).catch(() => false);
      const phoneBlockedPart1 = await soundBlocked(pa, false);
      const topEnd1 = phoneTop();
      // Part 2: B mutes, so the phone has no tone of B's to play back into its own microphone. 6 s of the room alone,
      // then 12 s of the spoken script from this machine's speakers: B hears the phone's real microphone.
      await pb.getByTestId('call-mute').click({ timeout: 15_000 });
      await expect(pb.getByTestId('call-mute')).toHaveText(CALL_COPY.micOff, { timeout: 10_000 });
      await pa.waitForTimeout(2_000);
      const q0 = await counterAt(pb, 'audio');
      const pq0 = await counterAt(pa, 'audio');
      await pa.waitForTimeout(6_000);
      const q1 = await counterAt(pb, 'audio');
      const pq1 = await counterAt(pa, 'audio');
      const quiet = q1.v - q0.v;
      const quietMs = q1.t - q0.t;
      // What the phone still received from B while B was muted: near nothing, or B's tone was still going out.
      const phoneWhileMuted = pq1.v - pq0.v;
      const phoneQuietMs = pq1.t - pq0.t;
      const eb0 = await counterAt(pb, 'audio');
      const cb0 = await concealAt(pb);
      // The pictures still move while the phone is heard: frames decoded on both pages over the speech window.
      const fs0 = { a: await counterAt(pa, 'video'), b: await counterAt(pb, 'video') };
      const ts0 = { a: await tile(pa), b: await tile(pb) };
      const ps0 = { a: await picture(pa), b: await picture(pb) };
      const zs0 = { a: await frozenAt(pa), b: await frozenAt(pb) };
      const pe0 = await counterAt(pa, 'audio');
      const t1 = Date.now();
      startSpeechLoop();
      const loop = speaker;
      // The test's own speech: its shell still running and a say process under it. Looked for once a second for 3 s at the
      // start, and up to 3 times 300 ms apart at the end (the loop starts a new say for each pass of the script).
      const sayRunning = () => {
        try {
          return !!loop?.pid && loop.exitCode === null && execFileSync('pgrep', ['-P', String(loop.pid), '-x', 'say'], { encoding: 'utf8', timeout: 5_000 }).trim().length > 0;
        } catch {
          return false;
        }
      };
      let speaking = false;
      for (let i = 0; i < 3 && !speaking; i++) {
        await pa.waitForTimeout(1_000);
        speaking = sayRunning();
      }
      // This machine's energy every 3 s of the speech: each part must carry the speech, not one brief burst.
      await pa.waitForTimeout(Math.max(0, 3_000 - (Date.now() - t1)));
      const eb3 = await counterAt(pb, 'audio');
      const cb3 = await concealAt(pb);
      await pa.waitForTimeout(Math.max(0, 6_000 - (Date.now() - t1)));
      const ebm = await counterAt(pb, 'audio');
      const cbm = await concealAt(pb);
      const fsm = { a: await counterAt(pa, 'video'), b: await counterAt(pb, 'video') };
      const tsm = { a: await tile(pa), b: await tile(pb) };
      const psm = { a: await picture(pa), b: await picture(pb) };
      const topSpeech = phoneTop();
      const speechNet: Net = { phone: phoneNet(), mac: macNet() };
      const candsSpeech = { phone: await pairs(pa).catch(() => null), mac: await pairs(pb).catch(() => null) };
      await pa.waitForTimeout(Math.max(0, 9_000 - (Date.now() - t1)));
      const eb9 = await counterAt(pb, 'audio');
      const cb9 = await concealAt(pb);
      await pa.waitForTimeout(Math.max(0, 12_000 - (Date.now() - t1)));
      let stillSpeaking = false;
      for (let i = 0; i < 3 && !stillSpeaking; i++) {
        if (i > 0) await pa.waitForTimeout(300);
        stillSpeaking = sayRunning();
      }
      const eb1 = await counterAt(pb, 'audio');
      const cb1 = await concealAt(pb);
      const fs1 = { a: await counterAt(pa, 'video'), b: await counterAt(pb, 'video') };
      const ts1 = { a: await tile(pa), b: await tile(pb) };
      const ps1 = { a: await picture(pa), b: await picture(pb) };
      const pe1 = await counterAt(pa, 'audio');
      const hearMs = Date.now() - t1;
      const bSpeechMs = eb1.t - eb0.t;
      const phoneDuringSpeech = pe1.v - pe0.v;
      const phoneSpeechMs = pe1.t - pe0.t;
      stopSpeaking();
      // What the room alone gave this machine at the quiet read's rate, over the speech reads' own interval.
      const roomOverWindow = quietMs > 0 ? (quiet / quietMs) * bSpeechMs : Number.NaN;
      const blockedAfter = { phone: await soundBlocked(pa, false), mac: await soundBlocked(pb, false) };
      const playing = { phone: phonePlayingPart1, mac: await audioPlaying(pb).catch(() => false) };
      // As in part 1: a freeze is added only when the next frame arrives, so a new frame must be decoded after the speech
      // window (a freeze still going fails), and the freeze totals are read after it. One second, as after part 1.
      await pa.waitForTimeout(1_000);
      const fsTail = { a: await counterAt(pa, 'video'), b: await counterAt(pb, 'video') };
      const tsTail = { a: await tile(pa), b: await tile(pb) };
      const zs1 = { a: await frozenAt(pa), b: await frozenAt(pb) };
      // The call path after the last media read, so the path check covers the second after the speech too.
      const cands = { phone: await pairs(pa).catch(() => null), mac: await pairs(pb).catch(() => null) };
      // Addresses again at the end, next to the final path read (an address can be replaced during the call).
      const ifacesEnd = { phone: phoneIfaces(), mac: macIfaces() };
      const after: Net = { phone: phoneNet(), mac: macNet() };
      const topAfter = phoneTop();
      const maxGap = await within(10_000, 'reading the phone frame-gap watch', pa.evaluate(() => {
        const g = (window as unknown as { __p1688gap?: { last: number; max: number; stop: boolean } }).__p1688gap;
        if (!g) return Number.NaN;
        g.stop = true;
        return Math.max(g.max, performance.now() - g.last);
      })).catch(() => Number.NaN);
      const gatewayAfter = macGateway();
      const tetheredAfter = phoneTethered();
      // The same selected pairs from the start of part 1 to the end of part 2: media counted went over the paths checked.
      const ids = (c: { id: string }[] | null) => JSON.stringify((c ?? []).map((x) => x.id));
      const samePath = [candsMid, candsSpeech, cands].every((c) => ids(candsStart.phone) === ids(c.phone) && ids(candsStart.mac) === ids(c.mac));
      // Each selected local candidate (its own address, else the address it was derived from) mapped to an interface.
      const onIface = (c: { address: string; related: string }, m: Map<string, string>) => m.get(norm(c.address)) ?? m.get(norm(c.related)) ?? '';
      const phonePath = (cands.phone ?? []).map((c) => onIface(c, ifacesEnd.phone) || onIface(c, ifaces.phone));
      const macPath = (cands.mac ?? []).map((c) => onIface(c, ifacesEnd.mac) || onIface(c, ifaces.mac));
      // The interface this machine routes each selected pair's REMOTE address over, in that address's family: a VPN or a
      // more specific route to the call server shows here even when the local address and default route say Wi-Fi.
      const macRoute = (cands.mac ?? []).map((c) => {
        const remote = norm(c.remote);
        if (!remote || !/^[0-9a-f:.]+$/.test(remote)) return '';
        try {
          const out = execFileSync('route', ['-n', 'get', ...(remote.includes(':') ? ['-inet6'] : []), remote], { encoding: 'utf8', timeout: 10_000 });
          return /interface: (\S+)/.exec(out)?.[1] ?? '';
        } catch {
          return '';
        }
      });
      // Share of the window's received audio made up for lost packets: speech chopped by loss fails, whatever its energy.
      type Cx = { made: number; all: number; total: number; got: number; lost: number };
      const madeUp = (x: Cx, y: Cx) => (y.made - x.made) / (y.total - x.total);
      // B's tone never pauses, so on the phone every made-up sample is loss, near-silent ones included.
      const madeUpAll = (x: Cx, y: Cx) => (y.all - x.all) / (y.total - x.total);
      // Share of the window's audio packets lost (a sender in a speech pause sends none, so pauses do not count).
      // No packet at all in an interval is a dropout: all of it lost.
      const packetLoss = (x: Cx, y: Cx) => {
        const sent = y.got - x.got + (y.lost - x.lost);
        return sent > 0 ? (y.lost - x.lost) / sent : 1;
      };
      const lossA = madeUpAll(ca0, ca1);
      const lossB = madeUp(cb0, cb1);
      const plA = packetLoss(ca0, ca1);
      const plB = packetLoss(cb0, cb1);
      // The same limits in each 3 s part, so a dropout of a part's length cannot hide in the whole window. A speech part
      // that is mostly pause carries few packets, so its packet loss counts only from 25 packets (half a second of speech).
      const caParts = [ca0, ca3, cam, ca9, ca1];
      const cbParts = [cb0, cb3, cbm, cb9, cb1];
      // A part counts when it carried `min` packets, or lost 5 or more (100 ms of speech; a DTX pause loses none).
      const worst = (xs: Cx[], f: (x: Cx, y: Cx) => number, min = 0) => Math.max(...xs.slice(1).map((y, i) => (y.got - xs[i]!.got + (y.lost - xs[i]!.lost) >= min || y.lost - xs[i]!.lost >= 5 ? f(xs[i]!, y) : 0)));
      const partLossA = Math.max(worst(caParts, madeUpAll), worst(caParts, packetLoss));
      // Each 3 s speech part must carry at least 1 s of voice (50 packets of 20 ms); a paused Opus stream sends about 7.
      const voicedB = Math.min(...cbParts.slice(1).map((y, i) => y.got - cbParts[i]!.got));
      const partLossB = Math.max(worst(cbParts, madeUp), worst(cbParts, packetLoss, 25));
      // Seconds the received picture was frozen, against the part's own measured length (limit 20%).
      const frozeA = z1.a - z0.a;
      const frozeB = z1.b - z0.b;
      const frozenOk = (z: number, x: Stamped, y: Stamped) => z < (0.2 * (y.t - x.t)) / 1000;
      const frozeSpeech = { a: zs1.a - zs0.a, b: zs1.b - zs0.b };
      const nums = [frozeSpeech.a, frozeSpeech.b, fsTail.a.v, fsTail.b.v, fsTail.a.t, fsTail.b.t, fTail.a.v, fTail.b.v, fTail.a.t, fTail.b.t, fs0.a.v, fs0.b.v, fsm.a.v, fsm.b.v, fs1.a.v, fs1.b.v, fs0.a.t, fs0.b.t, fsm.a.t, fsm.b.t, fs1.a.t, fs1.b.t,
        ts0.a.t, ts0.b.t, tsm.a.t, tsm.b.t, ts1.a.t, ts1.b.t, ts0.a.shown, ts0.b.shown, tsm.a.shown, tsm.b.shown, ts1.a.shown, ts1.b.shown, tsTail.a.shown, tsTail.b.shown, sTail.a.shown, sTail.b.shown, lossA, lossB, plA, plB, partLossA, partLossB, frozeA, frozeB, f0.a.v, f0.b.v, fm.a.v, fm.b.v, f1.a.v, f1.b.v, ea0.v, ea3.v, eam.v, ea9.v, ea1.v, eb0.v, eb3.v, ebm.v, eb9.v, eb1.v, quiet, roomOverWindow, phoneWhileMuted, phoneDuringSpeech,
        f0.a.t, f0.b.t, fm.a.t, fm.b.t, f1.a.t, f1.b.t, ea0.t, ea3.t, eam.t, ea9.t, ea1.t, q0.t, q1.t, pq0.t, pq1.t, eb0.t, eb3.t, ebm.t, eb9.t, eb1.t, pe0.t, pe1.t, s0.a.t, s0.b.t, sm.a.t, sm.b.t, s1.a.t, s1.b.t];
      // Energy and frame counts only grow; a drop means a statistics report went away or was replaced mid-window.
      const shrank = [fm.a.v - f0.a.v, fm.b.v - f0.b.v, f1.a.v - fm.a.v, f1.b.v - fm.b.v, ea1.v - ea0.v, ea3.v - ea0.v, eam.v - ea3.v, ea9.v - eam.v, ea1.v - ea9.v, eb3.v - eb0.v, ebm.v - eb3.v, eb9.v - ebm.v, eb1.v - eb9.v, quiet, phoneWhileMuted, phoneDuringSpeech, ca1.all - ca0.all, cb1.made - cb0.made, fsm.a.v - fs0.a.v, fs1.a.v - fsm.a.v, fsm.b.v - fs0.b.v, fs1.b.v - fsm.b.v, frozeSpeech.a, frozeSpeech.b, fsTail.a.v - fs1.a.v, fsTail.b.v - fs1.b.v, tsTail.a.shown - ts1.a.shown, tsTail.b.shown - ts1.b.shown, sTail.a.shown - s1.a.shown, sTail.b.shown - s1.b.shown, fTail.a.v - f1.a.v, fTail.b.v - f1.b.v, ca1.got - ca0.got, cb1.got - cb0.got, frozeA, frozeB, ...caParts.slice(1).map((y, i) => y.all - caParts[i]!.all), ...cbParts.slice(1).map((y, i) => y.made - cbParts[i]!.made), ...[caParts, cbParts].flatMap((xs) => xs.slice(1).map((y, i) => y.got - xs[i]!.got))].some((d) => d < 0) || [caParts, cbParts].some((xs) => xs.slice(1).some((y, i) => !(y.total - xs[i]!.total > 0))) || !(ca1.total - ca0.total > 0) || !(cb1.total - cb0.total > 0) || !(ca1.got - ca0.got > 0) || !(cb1.got - cb0.got > 0);
      // Seeing: at least 24 new frames decoded AND presented by the tile in 12 s (2 a second), at least 12 decoded and 12 shown in each
      // half, still playing, picture there.
      type Tile = { t: number; width: number; shown: number; playing: boolean };
      // The 2-a-second floor applies to each half's own length, so a stretched window needs more frames, not fewer.
      type Stamped = { v: number; t: number };
      const sees = (x: Stamped, m: Stamped, y: Stamped, sa: Tile, smid: Tile, sb: Tile) => {
        const need1 = Math.max(12, (2 * (m.t - x.t)) / 1000);
        const need2 = Math.max(12, (2 * (y.t - m.t)) / 1000);
        const shown1 = Math.max(12, (2 * (smid.t - sa.t)) / 1000);
        const shown2 = Math.max(12, (2 * (sb.t - smid.t)) / 1000);
        return m.v - x.v >= need1 && y.v - m.v >= need2 && smid.shown - sa.shown >= shown1 && sb.shown - smid.shown >= shown2 && sb.playing && sb.width > 0;
      };
      // Hearing: energy growth of at least 0.001 in the window (about -41 dBFS held 12 s), well above silence. For this
      // machine it must also be at least twice what the room alone gave at the quiet read's rate over the same length, so
      // room noise alone cannot pass it.
      // The floor is per 12 s, scaled to the reads' own interval, so a stretched window needs more sound, not less.
      const hears = (d: number, ms: number) => d >= 0.001 * Math.max(1, ms / 12_000);
      // And the picture itself: not near black (mean grey level over 8 of 255) and not the same image 12 s apart.
      // Checked in each half: lit at the middle and the end, and changed within each half.
      const live = (x: number[], m: number[], y: number[]) => mean(m) > 8 && mean(y) > 8 && changed(x, m) && changed(m, y);
      // The speech window applies part 1's picture rules in each 6 s half: frames decoded and shown, the image lit and
      // changing, frozen under 20%, and a new frame after it. So the pictures still move while the phone is heard.
      const seesInSpeech = {
        a: sees(fs0.a, fsm.a, fs1.a, ts0.a, tsm.a, ts1.a) && live(ps0.a, psm.a, ps1.a) && fsTail.a.v - fs1.a.v >= 1 && tsTail.a.shown - ts1.a.shown >= 1 && frozenOk(frozeSpeech.a, fs0.a, fs1.a),
        b: sees(fs0.b, fsm.b, fs1.b, ts0.b, tsm.b, ts1.b) && live(ps0.b, psm.b, ps1.b) && fsTail.b.v - fs1.b.v >= 1 && tsTail.b.shown - ts1.b.shown >= 1 && frozenOk(frozeSpeech.b, fs0.b, fs1.b),
      };
      const aSees = sees(f0.a, fm.a, f1.a, s0.a, sm.a, s1.a) && live(pic0.a, picMid.a, pic1.a) && frozenOk(frozeA, f0.a, f1.a) && sTail.a.shown - s1.a.shown >= 1 && fTail.a.v - f1.a.v >= 1 && seesInSpeech.a;
      const bSees = sees(f0.b, fm.b, f1.b, s0.b, sm.b, s1.b) && live(pic0.b, picMid.b, pic1.b) && frozenOk(frozeB, f0.b, f1.b) && sTail.b.shown - s1.b.shown >= 1 && fTail.b.v - f1.b.v >= 1 && seesInSpeech.b;
      const roomRate = quiet / quietMs;
      // Each 3 s part of a window at the same rate as the whole: the floor in proportion to the part's own length.
      type At = { v: number; t: number };
      const heardPart = (x: At, y: At) => y.v - x.v >= (0.001 * (y.t - x.t)) / 12_000;
      const speechPart = (x: At, y: At) => heardPart(x, y) && y.v - x.v >= 2 * roomRate * (y.t - x.t);
      const parts = (xs: At[], ok: (x: At, y: At) => boolean) => xs.slice(1).every((y, i) => ok(xs[i]!, y));
      const aHears = hears(ea1.v - ea0.v, ea1.t - ea0.t) && parts([ea0, ea3, eam, ea9, ea1], heardPart) && lossA < 0.2 && plA < 0.2 && partLossA < 0.2 && !blockedBefore.phone && !phoneBlockedPart1 && playing.phone;
      const bHears = hears(eb1.v - eb0.v, bSpeechMs) && eb1.v - eb0.v >= 2 * roomOverWindow && parts([eb0, eb3, ebm, eb9, eb1], speechPart) && lossB < 0.2 && plB < 0.2 && partLossB < 0.2 && voicedB >= 50 && speaking && !blockedBefore.mac && !blockedAfter.mac && playing.mac;
      // Camera requests (add_track, kind 4) each page sent since the press: a second one means the camera was asked for again.
      const cameraRequests = (p: Page, since: number) => within(5_000, 'counting the camera requests', p.evaluate((from: number) =>
        (window as unknown as { __p1688: Probe }).__p1688.sig.filter((m) => m.t >= from && m.d === 'out' && m.f === 4).length, since))
        .then((n) => ({ n, why: '' })).catch((e: unknown) => ({ n: null, why: clean(String(e)).slice(0, 80) }));
      const asked = { phone: await cameraRequests(pa, camAt.phone), mac: await cameraRequests(pb, camAt.mac) };
      const asks = { phone: asked.phone.n, mac: asked.mac.n };
      const phoneLate = lateAnswersExcused(phoneErrors.slice(phoneErrorsFrom), asks.phone);
      const macLate = lateAnswersExcused(bPageErrors.slice(bErrorsFrom), asks.mac);
      const errors = [...phoneLate.counted.map((e) => `phone: ${e}`), ...macLate.counted.map((e) => `this machine: ${e}`)];
      const excused = phoneLate.excused.length + macLate.excused.length;
      const excusedLine = `camera requests since the press: phone ${asks.phone ?? `unread (${asked.phone.why})`}, this machine ${asks.mac ?? `unread (${asked.mac.why})`}; late answers to a dropped camera request set aside: phone ${phoneLate.excused.length}, this machine ${macLate.excused.length}`;
      progress(`networks: part 1 ${seeMs} ms; phone decodes ${f1.a.v - f0.a.v} frames (${fm.a.v - f0.a.v} + ${f1.a.v - fm.a.v}), its tile shows ${s1.a.shown - s0.a.shown} (playing ${s1.a.playing}, ${s1.a.width} px); this machine decodes ${f1.b.v - f0.b.v} (${fm.b.v - f0.b.v} + ${f1.b.v - fm.b.v}), shows ${s1.b.shown - s0.b.shown} (playing ${s1.b.playing}, ${s1.b.width} px); phone's sound energy from B ${(ea1.v - ea0.v).toFixed(4)}; picture mean grey (middle, end) and changed (each half): phone ${mean(picMid.a).toFixed(0)}, ${mean(pic1.a).toFixed(0)}, ${changed(pic0.a, picMid.a)}/${changed(picMid.a, pic1.a)}; this machine ${mean(picMid.b).toFixed(0)}, ${mean(pic1.b).toFixed(0)}, ${changed(pic0.b, picMid.b)}/${changed(picMid.b, pic1.b)}`);
      const seg = (xs: At[]) => xs.slice(1).map((y, k) => (y.v - xs[k]!.v).toFixed(4)).join(', ');
      progress(`networks: sound in 3 s parts, phone from B ${seg([ea0, ea3, eam, ea9, ea1])}; this machine from the phone ${seg([eb0, eb3, ebm, eb9, eb1])} (room per 3 s at the quiet rate: ${(roomRate * 3_000).toFixed(4)}); audio made up for lost packets and packets lost (limit 20% each): phone ${(lossA * 100).toFixed(1)}% / ${(plA * 100).toFixed(1)}%, this machine ${(lossB * 100).toFixed(1)}% / ${(plB * 100).toFixed(1)}%; worst 3 s part: phone ${(partLossA * 100).toFixed(1)}%, this machine ${(partLossB * 100).toFixed(1)}%; picture frozen: phone ${frozeA.toFixed(2)} s, this machine ${frozeB.toFixed(2)} s; frames shown / decoded in the second after part 1: phone ${sTail.a.shown - s1.a.shown} / ${fTail.a.v - f1.a.v}, this machine ${sTail.b.shown - s1.b.shown} / ${fTail.b.v - f1.b.v}; phone tab's longest drawing gap ${Math.round(maxGap)} ms; frames decoded during the speech: phone ${fs1.a.v - fs0.a.v}, this machine ${fs1.b.v - fs0.b.v}, shown ${ts1.a.shown - ts0.a.shown} / ${ts1.b.shown - ts0.b.shown}, fewest voice packets in a speech part ${voicedB} (frozen ${frozeSpeech.a.toFixed(2)} s / ${frozeSpeech.b.toFixed(2)} s; decoded / shown after it: phone ${fsTail.a.v - fs1.a.v} / ${tsTail.a.shown - ts1.a.shown}, this machine ${fsTail.b.v - fs1.b.v} / ${tsTail.b.shown - ts1.b.shown}); speech errors: ${clean(fs.existsSync(sayErrFile) ? fs.readFileSync(sayErrFile, 'utf8').slice(0, 200) : '') || 'none'}`);
      progress(`networks: part 2 ${hearMs} ms; this machine's sound energy from the phone ${(eb1.v - eb0.v).toFixed(4)} (room only at the quiet rate over the same length: ${roomOverWindow.toFixed(4)}; the phone's sound from B while B was muted: ${phoneWhileMuted.toFixed(4)}, during the speech: ${phoneDuringSpeech.toFixed(4)}; speech started: ${speaking}); sound blocked before/after: phone ${blockedBefore.phone}/${blockedAfter.phone}, this machine ${blockedBefore.mac}/${blockedAfter.mac}; call audio playing: phone ${playing.phone}, this machine ${playing.mac}`);
      progress(`networks: this machine routes the call server's address over ${macRoute.map((i) => i || 'unread').join(', ') || 'nothing read'} (Wi-Fi port ${macWifiPort || 'unread'})`);
      progress(`networks: call path, phone ${JSON.stringify((cands.phone ?? []).map((c, i) => ({ type: c.type, protocol: c.protocol, iface: phonePath[i] || 'unmatched' })))}, this machine ${JSON.stringify((cands.mac ?? []).map((c, i) => ({ type: c.type, protocol: c.protocol, iface: macPath[i] || 'unmatched' })))}`);
      progress(`networks during: ${netLine(mid)}; in the speech: ${netLine(speechNet)}; after: ${netLine(after)}; app in front on the phone: ${[topJoin, topStart, topMid, topEnd1, topSpeech, topAfter].join(', ')}; this machine's gateway ${gatewayBefore || 'unread'}, then ${gatewayAfter || 'unread'}; same call path start to end: ${samePath}`);
      // Which read changed, when one did (2026-11-23: a run on mobile data changed path with only the final read printed).
      // Pair ids and candidate kinds only, never addresses.
      if (!samePath) {
        const kinds = (c: { id: string; type: string; protocol: string }[] | null) => (c ?? []).map((x) => `${x.id}:${x.type}/${x.protocol}`).join(' + ') || 'none';
        progress(`networks: call path reads (start, middle of part 1, speech, end): phone ${[candsStart, candsMid, candsSpeech, cands].map((c) => kinds(c.phone)).join(' | ')}; this machine ${[candsStart, candsMid, candsSpeech, cands].map((c) => kinds(c.mac)).join(' | ')}`);
      }
      progress(`networks: console and page errors during the call (sanitised, ${errors.length}): ${errors.slice(0, 5).join(' | ')}`);
      progress(`networks: ${excusedLine}`);
      const bright = { phone: await sourceBrightest(pa), mac: await sourceBrightest(pb) };
      const DARK = 40; // of 255: under this, the brightest pixel of the whole sent picture is still near black
      const darkLine = `the brightest pixel of what each camera sends, in part 1 then after the call: phone ${brightPhone1 ?? 'unread'} then ${bright.phone ?? 'unread'}, this machine ${brightMac1 ?? 'unread'} then ${bright.mac ?? 'unread'} (of 255; under ${DARK} is a dark scene)`;
      progress(`networks: ${darkLine}`);
      if ([candsStart, candsMid, candsSpeech, cands].some((c) => !c.phone || !c.mac)) verdict = 'NOT MEASURED (the call path could not be read from one of the two pages)';
      else if ([topJoin, topStart, topMid, topEnd1, topSpeech, topAfter].some((t) => t !== 'com.android.chrome')) verdict = `NOT MEASURED (Chrome was not in front on the phone: ${[topJoin, topStart, topMid, topEnd1, topSpeech, topAfter].join(', ')})`;
      else if (!(maxGap < 1_000)) verdict = `NOT MEASURED (the phone tab stopped drawing for ${Number.isFinite(maxGap) ? Math.round(maxGap) : 'unread'} ms during the call: Chrome left the screen)`;
      else if (!gatewayBefore || gatewayAfter !== gatewayBefore) verdict = `NOT MEASURED (this machine's gateway changed or was unread: ${gatewayBefore || 'unread'}, then ${gatewayAfter || 'unread'})`;
      else if (tetheredAfter === null || tetheredAfter.some((i) => /^(wlan|swlan|ap|softap)/.test(i))) verdict = `NOT MEASURED (the phone's hotspot was on or unread at the end: ${String(tetheredAfter)})`;
      else if (!samePath) verdict = 'NOT MEASURED (the call path changed during the measurement)';
      else if (!netOk(mid) || !netOk(speechNet) || !netOk(after)) verdict = `NOT MEASURED (a network changed during the call: part 1 ${netLine(mid)}; speech ${netLine(speechNet)}; after ${netLine(after)})`;
      else if (phonePath.length === 0 || phonePath.some((i) => phoneKind(i) !== 'MOBILE')) verdict = `NOT MEASURED (the phone's call path is not shown to be mobile data: ${phonePath.join(', ') || 'unread'})`;
      else if (macRoute.length === 0 || macRoute.some((i) => i !== macWifiPort)) verdict = `NOT MEASURED (this machine does not route the call server's address over Wi-Fi: ${macRoute.map((i) => i || 'unread').join(', ') || 'unread'})`;
      else if (macPath.length === 0 || macPath.some((i) => i !== macWifiPort)) verdict = `NOT MEASURED (this machine's call path is not shown to be Wi-Fi: ${macPath.join(', ') || 'unread'})`;
      else if (seeMs > 25_000 || hearMs > 25_000) verdict = `NOT MEASURED (a 12 s window stretched to ${seeMs} / ${hearMs} ms while the devices were read)`;
      else if (nums.some((n) => !Number.isFinite(n))) verdict = 'NOT MEASURED (a frame or sound count could not be read)';
      else if ([fm.a.t - f0.a.t, f1.a.t - fm.a.t, fm.b.t - f0.b.t, f1.b.t - fm.b.t, ea1.t - ea0.t, ea3.t - ea0.t, eam.t - ea3.t, ea9.t - eam.t, ea1.t - ea9.t, quietMs, phoneQuietMs, bSpeechMs, eb3.t - eb0.t, ebm.t - eb3.t, eb9.t - ebm.t, eb1.t - eb9.t, phoneSpeechMs,
        sm.a.t - s0.a.t, s1.a.t - sm.a.t, sm.b.t - s0.b.t, s1.b.t - sm.b.t, fsm.a.t - fs0.a.t, fs1.a.t - fsm.a.t, fsm.b.t - fs0.b.t, fs1.b.t - fsm.b.t,
        tsm.a.t - ts0.a.t, ts1.a.t - tsm.a.t, tsm.b.t - ts0.b.t, ts1.b.t - tsm.b.t,
        fTail.a.t - f1.a.t, fTail.b.t - f1.b.t, fsTail.a.t - fs1.a.t, fsTail.b.t - fs1.b.t, sTail.a.t - s1.a.t, sTail.b.t - s1.b.t, tsTail.a.t - ts1.a.t, tsTail.b.t - ts1.b.t].some((d) => !(d > 0))) verdict = 'NOT MEASURED (a statistics report did not advance between two reads)';
      else if ([ea3.t - ea0.t, eam.t - ea3.t, ea9.t - eam.t, ea1.t - ea9.t, eb3.t - eb0.t, ebm.t - eb3.t, eb9.t - ebm.t, eb1.t - eb9.t].some((d) => d < 2_000)) {
        // Slow device reads between two sound reads can squeeze a 3 s part to nothing, where a pause would read as silence.
        verdict = 'NOT MEASURED (slow reads squeezed a 3 s sound part under 2 s)';
      }
      else if ([pic0.a, pic0.b, picMid.a, picMid.b, pic1.a, pic1.b, ps0.a, ps0.b, psm.a, psm.b, ps1.a, ps1.b].some((x) => x.length === 0)) verdict = 'NOT MEASURED (a picture could not be read from one of the two pages)';
      else if (shrank) verdict = 'NOT MEASURED (a frame or sound count went down, so a statistics report changed during the measurement)';
      // With no sound at all in part 1 there is nothing to compare the mute with: the hearing check fails below instead.
      else if (ea1.v - ea0.v > 0 && (phoneWhileMuted / phoneQuietMs >= 0.05 * ((ea1.v - ea0.v) / (ea1.t - ea0.t)) || phoneDuringSpeech / phoneSpeechMs >= 0.05 * ((ea1.v - ea0.v) / (ea1.t - ea0.t)))) {
        // The proof's mute rule (decisions.md 2026-11-17): muted, the receiver's energy rate stays under 5% of the unmuted rate.
        verdict = `NOT MEASURED (B's sound still reached the phone after B muted: ${phoneWhileMuted.toFixed(4)} in the quiet read, ${phoneDuringSpeech.toFixed(4)} during the speech, against ${(ea1.v - ea0.v).toFixed(4)} unmuted in part 1)`;
      }
      else if (!speaking || !stillSpeaking) verdict = `NOT MEASURED (the spoken script was not running on this machine: at the start ${speaking}, at the end ${stillSpeaking})`;
      else {
        progress(`networks: video in, phone ${await videoIn(pa)}; this machine ${await videoIn(pb)}`);
        progress(`networks: video out, phone ${await videoOut(pa)}; this machine ${await videoOut(pb)}`);
        passed = aSees && bSees && aHears && bHears && errors.length === 0;
        // A dark scene on the sending side makes the picture check unjudgeable, never a failure of the call: the other
        // side shows what the camera sees. Only the picture check is set aside; any other failure still fails.
        // Set aside only for a MEASURED dark source (an unread one never excuses), and only when the receiving tile
        // decoded and showed frames in part 1: video that never arrived is a failure, however dark the scene.
        // The picture must also have kept moving: under the freeze limit, and a new frame decoded and shown after part 1.
        const gotFrames = (x: Stamped, y: Stamped, sx: Tile, sy: Tile) => y.v - x.v >= 12 && sy.shown - sx.shown >= 12;
        // Dark in part 1 AND after the call: a scene that went dark only at the end never excuses part 1.
        const dark = (x: number | null, y: number | null) => x !== null && y !== null && x < DARK && y < DARK;
        const keptMoving = (side: 'a' | 'b', froze: number) =>
          gotFrames(f0[side], f1[side], s0[side], s1[side]) && frozenOk(froze, f0[side], f1[side]) && sTail[side].shown - s1[side].shown >= 1 && fTail[side].v - f1[side].v >= 1;
        const darkFor = {
          a: dark(brightMac1, bright.mac) && keptMoving('a', frozeA),
          b: dark(brightPhone1, bright.phone) && keptMoving('b', frozeB),
        };
        if (!passed && aHears && bHears && errors.length === 0 && (aSees || darkFor.a) && (bSees || darkFor.b)) {
          verdict = `NOT MEASURED (a camera faces a dark scene, so the picture cannot be judged; ${darkLine}${excused ? `; ${excused} late answer(s) to a dropped camera request set aside` : ''}; light the scene or point the camera at something lit, and run again)`;
        }
        else verdict = passed ? `PASS (in the browsers; the phone's own loudness is not read, so the founder confirms hearing B's tone from the phone${excused ? `; ${excused} late answer(s) to a dropped camera request set aside, the camera having been asked for again` : ''})` : `FAIL (phone sees ${aSees}, hears ${aHears}; this machine sees ${bSees}, hears ${bHears}; errors ${errors.length}${excused ? `; ${excused} late answer(s) to a dropped camera request set aside` : ''})`;
      }
    } catch (e) {
      verdict = `NOT MEASURED (stopped before the verdict: ${clean(e instanceof Error ? e.message : String(e)).slice(0, 200)})`;
      progress(`networks: ${verdict}`);
      throw e;
    } finally {
      stopSpeaking();
      if (a) await leaveCall(a, 'A').catch(() => undefined);
      if (b) await leaveCall(b, 'B').catch(() => undefined);
    }
    progress(`networks: ${verdict}`);
    expect(passed, `two networks: ${verdict}`).toBe(true);
  });

  test('verdict: 3 of 3 runs passed in both orders', () => {
    test.skip(DIAG || TABS || NETWORKS_ONLY, 'full proof only');
    progress(`verdicts: ${verdicts.join('; ')}; runs repeated after a void: ${voidRepeats.length ? voidRepeats.join(', ') : 'none'}`);
    expectOrderPassed('capture-first');
    expectOrderPassed('call-first');
  });
});
