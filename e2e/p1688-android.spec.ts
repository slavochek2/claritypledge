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
 * Person B is local headless Chromium with stand-in devices and MUTES right after joining.
 * The phone is never changed with adb (only read-only getprop calls). Passes never reach output (clean()).
 * Progress lines are appended to the file named by P1688_REPORT after every run.
 */
import { test, expect, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership } from './helpers/test-organization';
import { RUN, signIn } from './helpers/test-chat';

/** Diagnosis mode (P1688_ANDROID_DIAG=1): three separating runs instead of the full proof. */
const DIAG = process.env.P1688_ANDROID_DIAG === '1';
/**
 * Tab diagnosis (P1688_ANDROID_TABS=1): after Decision Criteria 1 failed only in later runs of one reused phone tab,
 * three capture-first cycles in one tab, then three each in a fresh tab. Every sample is kept; nothing stops early.
 */
const TABS = process.env.P1688_ANDROID_TABS === '1';
const ON = process.env.P1688_ANDROID === '1' || DIAG || TABS;
const DIAG_JSON = process.env.P1688_DIAG_JSON ?? '';
const REPORT = process.env.P1688_REPORT ?? '';
const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const ORIGIN = 'http://localhost:5700';
const CDP = 'http://127.0.0.1:9222';
const RUN_SECONDS = 180;

/** One fixed script of plain English, spoken aloud by the Mac for the phone's microphone to hear. */
const SCRIPT = [
  'Thank you for joining the call today. I would like to start by reviewing what we agreed last week about the schedule for the project.',
  'The first task is to finish the report and send it to the team by Friday morning.',
  'The second task is to prepare a short presentation for the customer meeting on Tuesday.',
  'If anyone has questions about the budget, please raise them now, because we need to confirm the numbers before the end of the month.',
  'After that, we will talk about the new office, the travel plans for the spring, and who will be responsible for booking the rooms.',
  'Let us begin with the report.',
].join(' ');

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
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(TONE ? [`--use-file-for-fake-audio-capture=${TONE}`] : [])],
  },
});

interface Probe { pcs: RTCPeerConnection[]; tracks: MediaStreamTrack[] }

/** Runs in each page before its own scripts: keeps the page's peer connections so real statistics can be read. */
function installProbe() {
  const probe: Probe = { pcs: [], tracks: [] };
  (window as unknown as { __p1688: Probe }).__p1688 = probe;
  const Orig = window.RTCPeerConnection;
  class Wrapped extends Orig {
    constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
      super(...args);
      probe.pcs.push(this);
    }
  }
  window.RTCPeerConnection = Wrapped;
}

/** Words of a text, lower case, letters and digits only. */
function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9\s']/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean);
}

/** Word edit distance (substitution, insertion, deletion each 1) between the script and a transcript: the spec's score. */
function wordErrors(script: string[], heard: string[]): number {
  const prev = Array.from({ length: heard.length + 1 }, (_, j) => j);
  for (let i = 1; i <= script.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= heard.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (script[i - 1] === heard[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[heard.length];
}

/** How many of the script's words appear in the transcript (each transcript word used once). */
function wordsFound(script: string[], heard: string[]): number {
  const pool = new Map<string, number>();
  for (const w of heard) pool.set(w, (pool.get(w) ?? 0) + 1);
  let found = 0;
  for (const w of script) {
    const n = pool.get(w) ?? 0;
    if (n > 0) {
      found += 1;
      pool.set(w, n - 1);
    }
  }
  return found;
}

test.describe('P1688 real Android phone (Decision Criteria 1 and 3)', () => {
  test.skip(!ON, 'opt-in: needs the founder\'s phone on USB (P1688_ANDROID=1)');
  test.describe.configure({ mode: 'serial', retries: 0, timeout: 1_500_000 });

  const users: TestUser[] = [];
  let orgId = '';
  let conv = '';
  let storageKey = '';
  let phone: Page | null = null;
  /** One CDP connection to the phone for the whole run (TABS opens several tabs through it). */
  let cdpBrowser: Browser | null = null;
  let phoneCtx: BrowserContext | null = null;
  let localB: Page | null = null;
  const bContexts: BrowserContext[] = [];
  let speaker: ChildProcess | null = null;
  const stats = { passRequests: 0, usersCreated: 0, usersDeleted: 0, transcriptsStarted: 0, joins: 0, participantSeconds: 0 };
  const joinedAt = new Map<string, number>();
  const verdicts: string[] = [];
  const phoneErrors: string[] = [];
  const captureLines: string[] = [];
  let permissionNote = '';

  // ---- progress file ----------------------------------------------------------------------------------------
  function progress(line: string) {
    console.log(`P1688 ANDROID ${line}`);
    if (REPORT) fs.appendFileSync(REPORT, `- ${line}\n`);
  }

  // ---- the Mac speaking the script ---------------------------------------------------------------------------
  const scriptFile = path.join(os.tmpdir(), 'p1688-android-script.txt');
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
    let orgs = 0;
    let usersGone = 0;
    let skipped = 0;
    try {
      const found = await supabaseAdmin.from('organization').select('id').like('name', 'Android proof org %');
      for (const o of found.data ?? []) {
        const members = await supabaseAdmin.from('membership').select('user_id').eq('org_id', o.id);
        const chats = await supabaseAdmin.from('chat_conversations').select('id').eq('org_id', o.id);
        // A failed read looks like an empty list; deleting the organisation then would lose the only link to its users.
        if (members.error || chats.error) {
          skipped += 1;
          continue;
        }
        for (const c of chats.data ?? []) {
          await supabaseAdmin.from('chat_conversations').update({ calls_enabled: false }).eq('id', c.id);
          await supabaseAdmin.from('transcribe_rooms').delete().eq('conversation_id', c.id);
          await supabaseAdmin.from('chat_conversations').delete().eq('id', c.id);
        }
        await supabaseAdmin.from('organization').delete().eq('id', o.id);
        for (const m of members.data ?? []) {
          const prof = await supabaseAdmin.from('profiles').select('name').eq('id', m.user_id).maybeSingle();
          if (/^Phone[AB] /.test(String(prof.data?.name ?? ''))) {
            await deleteTestUser(m.user_id as string);
            usersGone += 1;
          }
        }
        orgs += 1;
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
    if (REPORT) fs.appendFileSync(REPORT, DIAG || TABS ? '\n### Android diagnosis: setup progress\n\n' : '\n## Android proof, attempt 2 (live progress, written by the spec after every run)\n\n');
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
    // The phone first: remove the test session from that origin and close ONLY the tab this run opened.
    await step('phone session removed', async () => {
      if (phone && !phone.isClosed()) await phone.evaluate((k) => localStorage.removeItem(k), storageKey);
      return undefined;
    });
    await step('phone tab closed', async () => {
      if (phone && !phone.isClosed()) await phone.close();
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
    progress(`phone tab errors seen (sanitised, ${phoneErrors.length}): ${phoneErrors.slice(0, 5).join(' | ')}`);
    if (failures.length) throw new Error(`p1688-android cleanup failed at: ${failures.join(', ')}`);
  });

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
    const page = await phoneCtx.newPage();
    phone = page;
    page.on('console', (m) => {
      const text = clean(m.text());
      if (m.type() === 'error') phoneErrors.push(text);
      // Every capture line, whatever its level, for the diagnosis.
      if (/\[room-capture\]|\[transcribe\]|ML Upload/.test(text)) captureLines.push(`${m.type()}: ${text}`);
    });
    page.on('pageerror', (e) => { phoneErrors.push(`pageerror: ${clean(e.message)}`); });
    page.on('request', (r) => { if (r.url().includes('/functions/v1/call-pass')) stats.passRequests += 1; });
    await page.addInitScript(installProbe); // this tab only, never the whole phone context
    await page.goto(`${ORIGIN}/tree/calls`);
    // The session goes into this ORIGIN's storage from this one tab, before the app starts, like setTestSession does.
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [storageKey, value]);
    await page.goto(`${ORIGIN}/tree/calls`);
    // Stop at once, before any 30 minutes of void runs, if the phone cannot reach the backend or the app.
    const unreachable = (why: string) => {
      progress(`STOPPED: the phone cannot reach the backend (${why}); no run was started`);
      throw new Error(`p1688-android: the phone cannot reach the backend (${why})`);
    };
    const reach = await page.evaluate(async ([url, key]) => {
      try {
        const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
        return { ok: res.ok, status: res.status };
      } catch (e) {
        return { ok: false, status: 0, error: String(e) };
      }
    }, [SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY ?? '']);
    if (!reach.ok) unreachable(`a direct request from the phone tab answered ${reach.status || 'nothing'}`);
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
    await page.addInitScript(installProbe);
    page.on('request', (r) => { if (r.url().includes('/functions/v1/call-pass')) stats.passRequests += 1; });
    await setTestSession(page, users[1].email);
    await page.goto('/tree/calls');
    await expect(page.getByTestId('call-chat-id')).toBeVisible({ timeout: 30_000 });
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
    if (await leave.isVisible({ timeout: 500 }).catch(() => false)) {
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
    const input = p.getByTestId('call-chat-id');
    if (await input.isEnabled()) await input.fill(conv);
    stats.transcriptsStarted += 1;
    await p.getByTestId('call-start-transcript').click();
    await expect(p.getByTestId('room-capture-bar')).toBeVisible({ timeout: 45_000 });
  }

  async function endTranscript(p: Page) {
    const end = p.getByTestId('room-capture-bar-end');
    if (await end.isVisible({ timeout: 1_000 }).catch(() => false)) {
      await end.click();
      await expect(p.getByTestId('room-capture-bar')).toHaveCount(0, { timeout: 30_000 });
    }
  }

  /** The highest meter value over about 1.5 s (speech has pauses; a single instant can read zero). */
  async function meterBurst(p: Page): Promise<number> {
    let max = 0;
    for (let i = 0; i < 10; i++) {
      const v = Number(await p.getByTestId('capture-level-meter').getAttribute('data-level', { timeout: 2_000 }).catch(() => '0'));
      if (Number.isFinite(v)) max = Math.max(max, v);
      await p.waitForTimeout(150);
    }
    return max;
  }

  const visible = (p: Page) => p.evaluate(() => document.visibilityState === 'visible');

  const inboundEnergy = (p: Page) => p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    let total = 0;
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      const report = await pc.getStats();
      for (const r of report.values()) {
        const s = r as { type: string; kind?: string; totalAudioEnergy?: number };
        if (s.type === 'inbound-rtp' && s.kind === 'audio') total += s.totalAudioEnergy ?? 0;
      }
    }
    return total;
  });

  // ---- reading the transcript --------------------------------------------------------------------------------
  /** Everything the capture of this chat has written since `sinceIso`: live transcript rows and chat messages. */
  async function transcriptSince(sinceIso: string): Promise<{ text: string; rows: number; source: string }> {
    const rooms = await supabaseAdmin.from('transcribe_rooms').select('id').eq('conversation_id', conv);
    const roomIds = (rooms.data ?? []).map((r) => r.id as string);
    const parts: string[] = [];
    let rows = 0;
    const sources: string[] = [];
    if (roomIds.length) {
      const m = await supabaseAdmin.from('transcribe_messages').select('text, created_at').in('room_id', roomIds).gte('created_at', sinceIso).order('created_at');
      if (m.data?.length) {
        parts.push(...m.data.map((r) => String(r.text)));
        rows += m.data.length;
        sources.push('transcribe_messages');
      }
    }
    const c = await supabaseAdmin.from('chat_messages').select('body, created_at').eq('conversation_id', conv).gte('created_at', sinceIso).order('created_at');
    if (c.data?.length) {
      const bodies = c.data.map((r) => String(r.body ?? '')).filter(Boolean);
      parts.push(...bodies);
      rows += bodies.length;
      if (bodies.length) sources.push('chat_messages');
    }
    return { text: parts.join(' '), rows, source: sources.join('+') || 'none' };
  }

  /** Waits (up to 2 minutes after the capture ended) for text to appear and settle. */
  async function readTranscript(sinceIso: string): Promise<{ text: string; rows: number; source: string; readable: boolean }> {
    const deadline = Date.now() + 120_000;
    let last = { text: '', rows: 0, source: 'none' };
    let stableSince = Date.now();
    while (Date.now() < deadline) {
      const now = await transcriptSince(sinceIso);
      if (now.text !== last.text) stableSince = Date.now();
      last = now;
      if (now.text && Date.now() - stableSince > 20_000) break;
      await new Promise((r) => setTimeout(r, 5_000));
    }
    return { ...last, readable: last.text.length > 0 };
  }

  async function scoreLine(label: string, sinceIso: string): Promise<{ line: string; readable: boolean; errors: number | null }> {
    const t = await readTranscript(sinceIso);
    const script = words(SCRIPT);
    if (!t.readable) return { line: `${label}: transcript NOT readable within 2 minutes of ending the capture (no rows in transcribe_messages or chat_messages)`, readable: false, errors: null };
    const heard = words(t.text);
    const found = wordsFound(script, heard);
    const errors = wordErrors(script, heard);
    return {
      line: `${label}: transcript readable from ${t.source} (${t.rows} rows, ${heard.length} words): ${found} of ${script.length} script words found (${Math.round((found / script.length) * 100)}%), word errors vs script ${errors}`,
      readable: true,
      errors,
    };
  }

  /** One order must be exactly 3 of 3 runs passing; anything else fails that order. */
  function expectOrderPassed(order: Order) {
    expect(
      verdicts.filter((v) => v.startsWith(`${order} run `)),
      `${order}: the rule is 3 of 3 runs passing; anything else fails that order`,
    ).toEqual([`${order} run 1: pass`, `${order} run 2: pass`, `${order} run 3: pass`]);
  }

  // ---- one 3-minute run --------------------------------------------------------------------------------------
  type Order = 'capture-first' | 'call-first';
  interface RunResult { status: 'pass' | 'fail' | 'void'; minMeter: number; energyGrewEveryTime: boolean; detail: string; transcript: string }

  async function oneRun(browser: Browser, order: Order): Promise<RunResult> {
    const a = await openPhone();
    const b = await openB(browser);
    let minMeter = Infinity;
    let energyOk = true;
    const fail = (detail: string): RunResult => ({ status: 'fail', minMeter: minMeter === Infinity ? 0 : minMeter, energyGrewEveryTime: energyOk, detail, transcript: '' });
    const voided = (detail: string): RunResult => ({ status: 'void', minMeter: minMeter === Infinity ? 0 : minMeter, energyGrewEveryTime: energyOk, detail, transcript: '' });
    startSpeakingLoop();
    try {
      if (!(await visible(a))) return voided('the phone page was hidden at the start');
      if (order === 'capture-first') {
        await startTranscript(a);
        const m0 = await meterBurst(a);
        minMeter = Math.min(minMeter, m0);
        if (m0 <= 0) return fail(`capture meter was ${m0} before the call (sample "start")`);
        await joinCall(a, 'A');
        await joinCall(b, 'B');
      } else {
        await joinCall(a, 'A');
        await joinCall(b, 'B');
      }
      await b.getByTestId('call-mute').click();
      const e0 = await inboundEnergy(b);
      await b.waitForTimeout(4_000);
      const e1 = await inboundEnergy(b);
      if (!(e1 > e0)) return fail(`B's inbound energy did not grow right after joining (${e0} to ${e1})`);
      if (order === 'call-first') {
        await startTranscript(a);
        const m0 = await meterBurst(a);
        minMeter = Math.min(minMeter, m0);
        if (m0 <= 0) return fail(`capture meter was ${m0} after starting capture during the call (sample "start")`);
      }
      // 3 minutes: the meter every 5 s, B's inbound energy every 15 s.
      let lastEnergy = await inboundEnergy(b);
      const t0 = Date.now();
      let tick = 0;
      while (Date.now() - t0 < RUN_SECONDS * 1000) {
        tick += 1;
        await a.waitForTimeout(3_500); // plus the 1.5 s burst: one sample about every 5 s
        const at = Math.round((Date.now() - t0) / 1000);
        if (!(await visible(a))) return voided(`the phone page was hidden at ${at} s`);
        const level = await meterBurst(a);
        minMeter = Math.min(minMeter, level);
        if (level <= 0) return fail(`capture meter was ${level} at ${at} s (sample ${tick})`);
        if (tick % 3 === 0) {
          const e = await inboundEnergy(b);
          if (!(e > lastEnergy)) {
            energyOk = false;
            return fail(`B's inbound energy from A did not grow at ${at} s (${lastEnergy} to ${e}, sample ${tick})`);
          }
          lastEnergy = e;
        }
      }
      if (order === 'capture-first') {
        await leaveCall(a, 'A');
        // 15 s more: capture still recording and the meter still moves
        for (let i = 0; i < 3; i++) {
          await a.waitForTimeout(3_500);
          if (!(await visible(a))) return voided('the phone page was hidden after the call left');
          if (!(await a.getByTestId('room-capture-bar').isVisible())) return fail(`capture bar gone ${i * 5 + 5} s after the call left`);
          const level = await meterBurst(a);
          minMeter = Math.min(minMeter, level);
          if (level <= 0) return fail(`capture meter was ${level} ${i * 5 + 5} s after the call left`);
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
      return { status: 'pass', minMeter, energyGrewEveryTime: energyOk, detail: 'every sample held', transcript: '' };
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

  async function runOrder(browser: Browser, order: Order) {
    for (let n = 1; n <= 3; n++) {
      const since = new Date().toISOString();
      let r = await oneRun(browser, order);
      if (r.status === 'void') {
        progress(`${order} run ${n}: VOID (${r.detail}); repeating once`);
        r = await oneRun(browser, order);
      }
      const t = await scoreLine(`${order} run ${n}`, since);
      // The share of script words found is reported but not gated, because the spec pre-registers no threshold
      // for it; only an empty transcript fails the run.
      if (r.status === 'pass' && !t.readable) {
        r = { ...r, status: 'fail', detail: 'no transcript text within 2 minutes of ending the capture' };
      }
      progress(`${order} run ${n}: ${r.status.toUpperCase()}, min meter ${r.minMeter.toFixed(3)}, energy grew at every sample: ${r.energyGrewEveryTime}, ${r.detail}. ${t.line}`);
      verdicts.push(`${order} run ${n}: ${r.status}`);
      if (r.status === 'fail') {
        progress(`${order}: STOPPED at run ${n} (the spec's stop rule); not retried`);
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

  /** What B's browser reports about the audio arriving from the phone (summed over its open connections). */
  const inboundAudioStats = (p: Page) => p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    const out = { packetsReceived: 0, totalAudioEnergy: 0, audioLevel: 0, concealedSamples: 0, packetsLost: 0, totalSamplesReceived: 0, connectionStates: [] as string[] };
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
        }
      }
    }
    return out;
  });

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
    test.skip(DIAG || TABS, 'full proof only');
    await runOrder(browser, 'capture-first');
    expectOrderPassed('capture-first'); // a failing test stops the serial rest of the file
  });

  test('Order 2: call first, 3 runs of 3 minutes', async ({ browser }) => {
    test.skip(DIAG || TABS, 'full proof only');
    await runOrder(browser, 'call-first');
    expectOrderPassed('call-first');
  });

  test('Criteria 3: the same script once with a call on and once with it off, capture running both times', async ({ browser }) => {
    test.skip(DIAG || TABS, 'full proof only');
    const a = await openPhone();
    const b = await openB(browser);
    const readings: { which: 'ON' | 'OFF'; readable: boolean; errors: number | null; void?: boolean }[] = [];
    for (const callOn of [true, false]) {
      const since = new Date().toISOString();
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
      const score = await scoreLine(`criteria 3, call ${callOn ? 'ON' : 'OFF'}`, since);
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

  test('verdict: 3 of 3 runs passed in both orders', () => {
    test.skip(DIAG || TABS, 'full proof only');
    progress(`verdicts: ${verdicts.join('; ')}`);
    expectOrderPassed('capture-first');
    expectOrderPassed('call-first');
  });
});
