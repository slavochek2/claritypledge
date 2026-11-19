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
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership } from './helpers/test-organization';
import { RUN } from './helpers/test-chat';
import { SCRIPT, words, wordsFound, within, writeSpeechWav } from './helpers/p1688-proof';

const LIVE = process.env.P1688_LIVE === '1';
const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1688-shots';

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

const TONE = LIVE ? writeToneWav() : '';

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
}

/**
 * Runs in every page before its own scripts: keeps every peer connection the page makes, and every media
 * track it is handed (from getUserMedia, and from track.clone()), so the test can read real statistics and
 * check that hardware really was released.
 */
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
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    const stream = await gum(c);
    probe.tracks.push(...stream.getTracks());
    return stream;
  };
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
  test.describe.configure({ mode: 'serial', retries: 0, timeout: 150_000 });

  const users: TestUser[] = [];
  let orgId = '';
  let conv = '';
  const contexts: BrowserContext[] = [];
  const pages: Page[] = [];
  let consoleErrors: string[] = [];
  const joinedAt = new Map<Page, number>();

  /** Counted from the run itself, printed once at the end (spec cost budget). */
  const stats = { passRequests: 0, tokenRequests: 0, usersCreated: 0, usersDeleted: 0, orgsCreated: 0, membershipsCreated: 0, transcriptsStarted: 0, joins: 0, participantSeconds: 0 };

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
    if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
      throw new Error('p1688-calls: VITE_SUPABASE_URL is not the TEST server; refusing to run');
    }
    // Every id is registered the moment it exists, so a setup that dies halfway is still cleaned up.
    for (const label of ['A', 'B', 'C']) {
      const u = await createTestUser({ name: `Call${label} ${RUN}` });
      users.push(u);
      stats.usersCreated += 1;
    }
    const org = await createTestOrganization({ name: `Call page org ${RUN}` });
    orgId = org.id;
    stats.orgsCreated += 1;
    for (const u of users) {
      await createTestMembership(orgId, u.user.id);
      stats.membershipsCreated += 1;
    }
    // The organisation's group chat: use the one that exists, or make it.
    const existing = await supabaseAdmin.from('chat_conversations').select('id').eq('org_id', orgId).eq('kind', 'group').maybeSingle();
    if (existing.error) throw new Error(`group chat lookup: ${existing.error.message}`);
    if (existing.data) conv = existing.data.id;
    else {
      const made = await supabaseAdmin.from('chat_conversations').insert({ kind: 'group', org_id: orgId }).select('id').single();
      if (made.error || !made.data) throw new Error(`group chat insert: ${made.error?.message}`);
      conv = made.data.id;
    }
    await setSwitch(true);
    fs.mkdirSync(SHOTS, { recursive: true });
  });

  test.beforeEach(() => {
    consoleErrors = [];
  });

  test.afterEach(async () => {
    // Wind down first, so a failed case cannot leave a transcript or a call running and errors raised while
    // leaving are caught: end the transcript, leave the call and wait for idle, close the browsers, THEN read errors.
    for (const p of pages) {
      try {
        const end = p.getByTestId('room-capture-bar-end');
        if (await end.isVisible({ timeout: 500 })) {
          await end.click({ timeout: 2_000 });
          await expect(p.getByTestId('room-capture-bar')).toHaveCount(0, { timeout: 15_000 });
        }
      } catch { /* closing the context ends the capture's microphone anyway */ }
      try {
        const leave = p.getByTestId('call-leave');
        if (await leave.isVisible({ timeout: 500 })) {
          await leave.click({ timeout: 2_000 });
          await expect(p.getByTestId('call-status')).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });
        }
      } catch { /* closing the context ends the call anyway */ }
      endPerson(p);
    }
    for (const c of contexts.splice(0)) await c.close().catch(() => undefined);
    pages.length = 0;
    // Any console or page error in any case fails that case (messages are already sanitised).
    expect(consoleErrors, 'console or page errors during the case').toEqual([]);
  });

  test.afterAll(async () => {
    if (!LIVE) return;
    test.setTimeout(240_000);
    const failures: string[] = [];
    const step = async (name: string, fn: () => PromiseLike<{ error: { message: string } | null } | undefined>) => {
      try {
        const r = await fn();
        if (r && r.error) failures.push(name);
      } catch {
        failures.push(name);
      }
    };
    // Order: switch off, transcript rooms, chats, organisation (its memberships go with it), users. Every step is attempted.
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
    console.log(`P1688 TRAFFIC ${JSON.stringify({ ...stats, participantMinutes: Math.round((stats.participantSeconds / 60) * 100) / 100 })}`);
    if (failures.length) throw new Error(`p1688-calls cleanup failed at: ${failures.join(', ')}`);
  });

  /** Error and request listeners for one page of the run. */
  function watch(page: Page) {
    pages.push(page);
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(clean(m.text())); });
    page.on('pageerror', (e) => { consoleErrors.push(`pageerror: ${clean(e.message)}`); });
    page.on('request', (r) => {
      const u = r.url();
      if (u.includes('/functions/v1/call-pass')) stats.passRequests += 1;
      if (u.includes('/auth/v1/token')) stats.tokenRequests += 1;
    });
  }

  /**
   * `limits` (cases 11 and on): every action, read and page load on this page has a time limit that names the step.
   * `baseURL`: for a browser this file launches itself (the speaking stand-in), whose contexts get no config defaults.
   */
  async function person(browser: Browser, user: TestUser, size = { width: 1280, height: 800 }, opts: { limits?: boolean; baseURL?: string } = {}): Promise<Page> {
    const context = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: size, ...(opts.baseURL ? { baseURL: opts.baseURL } : {}) });
    contexts.push(context);
    await context.addInitScript(installProbe);
    const page = await context.newPage();
    if (opts.limits) {
      page.setDefaultTimeout(15_000);
      page.setDefaultNavigationTimeout(60_000);
    }
    watch(page);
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
    const input = page.getByTestId('call-chat-id');
    if (await input.isEnabled()) await input.fill(conv); // locked (already filled) once a transcript runs from this page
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

  const remoteTiles = (p: Page) => p.locator('[data-testid="call-tile"][data-local="false"]');
  /** With two people in the call, the one tile on `p` that is not its own. */
  const tileOfAOn = (p: Page) => remoteTiles(p).first();
  const remoteSpeaking = (p: Page) => p.locator('[data-testid="call-tile"][data-local="false"][data-speaking="true"]');

  /** True when a real inbound audio stream on this page has carried sound (the browser's own statistics). */
  const hasInboundAudioEnergy = (p: Page) => p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    for (const pc of pcs) {
      const report = await pc.getStats();
      for (const r of report.values()) {
        const s = r as { type: string; kind?: string; totalAudioEnergy?: number; audioLevel?: number };
        if (s.type === 'inbound-rtp' && s.kind === 'audio' && ((s.totalAudioEnergy ?? 0) > 0 || (s.audioLevel ?? 0) > 0)) return true;
      }
    }
    return false;
  });

  /** Total audio energy received so far on this page's open connections (it only ever grows while sound arrives). */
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

  /** Sound is arriving NOW: the energy read, a sustained wait, and a second read that must be larger (not just earlier sound). */
  async function expectStillHearing(p: Page, label: string, waitMs = 3_000) {
    const before = await inboundEnergy(p);
    await p.waitForTimeout(waitMs);
    const after = await inboundEnergy(p);
    expect(after, `${label}: inbound audio energy grew over ${waitMs} ms (${before} to ${after})`).toBeGreaterThan(before);
  }

  /** How much inbound audio energy arrived over `waitMs`. */
  async function growth(p: Page, waitMs: number) {
    const before = await inboundEnergy(p);
    await p.waitForTimeout(waitMs);
    return (await inboundEnergy(p)) - before;
  }

  /** The local candidate type of each connection's selected pair ('relay', 'srflx', 'host' ...). */
  const selectedLocalCandidateTypes = (p: Page) => p.evaluate(async () => {
    const { pcs } = (window as unknown as { __p1688: Probe }).__p1688;
    const out: string[] = [];
    for (const pc of pcs) {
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
  });

  /** Tracks this page was handed that are still live, by kind. */
  const liveTracks = (p: Page, kind?: 'audio' | 'video') => p.evaluate((k) => {
    const { tracks } = (window as unknown as { __p1688: Probe }).__p1688;
    return tracks.filter((t) => t.readyState === 'live' && (!k || t.kind === k)).length;
  }, kind);
  const recordedTracks = (p: Page, kind: 'audio' | 'video') => p.evaluate((k) => (window as unknown as { __p1688: Probe }).__p1688.tracks.filter((t) => t.kind === k).length, kind);

  /** The speaking mark AND real sound arriving (inbound audio statistics) AND a playing remote audio element. */
  async function expectHearsRemote(p: Page) {
    await expect(remoteSpeaking(p).first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => hasInboundAudioEnergy(p), { timeout: 15_000, message: 'inbound audio energy above zero' }).toBe(true);
    await expect.poll(() => p.evaluate(() => [...document.querySelectorAll('audio')].filter((a) => !a.paused).length), { timeout: 15_000 }).toBeGreaterThan(0);
  }

  // ---- bounded reads for cases 11 and on (decisions.md 2026-11-19 [process]: every step has a time limit) ---------
  const energyNow = (p: Page, who: string) => within(15_000, `reading ${who}'s inbound audio energy`, inboundEnergy(p));
  const liveNow = (p: Page, who: string, kind?: 'audio' | 'video') => within(10_000, `counting ${who}'s live ${kind ?? 'media'} tracks`, liveTracks(p, kind));
  const recordedNow = (p: Page, who: string, kind: 'audio' | 'video') => within(10_000, `counting ${who}'s ${kind} tracks so far`, recordedTracks(p, kind));
  const meterLevel = (p: Page) => within(5_000, 'reading the capture level meter', p.getByTestId('capture-level-meter').getAttribute('data-level').then(Number));

  /** Sound is arriving at `p` now: two bounded reads `waitMs` apart, the second larger. */
  async function hearingNow(p: Page, who: string, label: string, waitMs = 3_000) {
    const before = await energyNow(p, who);
    await p.waitForTimeout(waitMs);
    const after = await energyNow(p, who);
    expect(after, `${label}: ${who}'s inbound audio energy grew over ${waitMs} ms (${before} to ${after})`).toBeGreaterThan(before);
  }

  /** The capture level meter reads above 0 within 15 s. */
  async function meterMoves(p: Page, label: string) {
    await expect.poll(() => meterLevel(p).catch(() => 0), { timeout: 15_000, message: `${label}: capture level meter above 0` }).toBeGreaterThan(0);
  }

  /** Signs this page out through the app's own client, as a sign-out elsewhere reaches it. Local scope: the cached test session stays valid for later cases. */
  async function signOutPage(p: Page, who: string) {
    // The dev server serves the app's own client module at this URL, so this is the instance the page already uses.
    await within(15_000, `signing ${who} out`, p.evaluate(async (url) => {
      const mod = (await import(/* @vite-ignore */ url)) as { supabase: { auth: { signOut(o: { scope: 'local' }): Promise<unknown> } } };
      await mod.supabase.auth.signOut({ scope: 'local' });
    }, '/src/lib/supabase.ts'));
  }

  /** Starts the transcript from this page for the chat and waits for the bar (the chat id is filled first when it is still editable). */
  async function startTranscript(p: Page) {
    const input = p.getByTestId('call-chat-id');
    if (await input.isEnabled({ timeout: 5_000 })) await input.fill(conv);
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

  /** Rows in `after` that were not in `before`, their text, and how many script words that text holds. */
  function newRows(before: Array<{ id: string }>, after: Array<{ id: string; text: string }>) {
    const seen = new Set(before.map((r) => r.id));
    const rows = after.filter((r) => !seen.has(r.id));
    const text = rows.map((r) => r.text).join(' ');
    return { rows: rows.length, text, scriptWords: wordsFound(words(SCRIPT), words(text)) };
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
    const loud = await growth(b, 3_000);
    expect(loud, "B's inbound audio energy growth over 3 s while A is unmuted").toBeGreaterThan(0);
    await a.getByTestId('call-mute').click();
    await expect(remoteTiles(b).first()).toHaveAttribute('data-muted', 'true', { timeout: 15_000 });
    await expect(remoteSpeaking(b)).toHaveCount(0, { timeout: 15_000 });
    const until = Date.now() + 5_000;
    while (Date.now() < until) {
      expect(await remoteSpeaking(b).count()).toBe(0);
      await b.waitForTimeout(250);
    }
    await b.waitForTimeout(2_000); // buffered audio drains
    const quiet = await growth(b, 3_000);
    expect(quiet, "B's inbound audio energy must not go backwards (a connection closed mid-measurement)").toBeGreaterThanOrEqual(0);
    expect(quiet, "B's inbound audio energy while A is muted (must be near zero against the unmuted growth)").toBeLessThan(loud * 0.05);
    await a.getByTestId('call-mute').click();
    await expect(remoteTiles(b).first()).toHaveAttribute('data-muted', 'false', { timeout: 15_000 });
    await expect(remoteSpeaking(b).first()).toBeVisible({ timeout: 15_000 });
    await expectStillHearing(b, 'after unmute');
  });

  test('5. camera: B sees A\'s video; off releases the camera and B sees the avatar; Leave ends every track', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    await join(a);
    await join(b);
    await a.getByTestId('call-camera').click();
    await expect(a.getByTestId('call-camera')).toContainText('Turn camera off', { timeout: 15_000 });
    expect(await recordedTracks(a, 'video'), 'the camera was opened once').toBeGreaterThan(0);
    expect(await liveTracks(a, 'video'), 'camera live while on').toBeGreaterThan(0);
    const video = remoteTiles(b).first().getByTestId('call-video');
    await expect(video).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
    await a.getByTestId('call-camera').click();
    await expect(remoteTiles(b).first().getByTestId('call-video')).toHaveCount(0, { timeout: 15_000 });
    await expect(remoteTiles(b).first().getByTestId('person-avatar')).toBeVisible();
    await expect.poll(() => liveTracks(a, 'video'), { message: 'every video track ended after camera-off', timeout: 10_000 }).toBe(0);
    expect(await a.evaluate(() => document.querySelectorAll('video').length)).toBe(0);
    // Turn it on again, then Leave: nothing the call holds may stay live (no capture runs in this case).
    await a.getByTestId('call-camera').click();
    await expect(a.getByTestId('call-camera')).toContainText('Turn camera off', { timeout: 15_000 });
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
    await a.getByTestId('call-start-transcript').click();
    const bar = a.getByTestId('room-capture-bar');
    await expect(bar).toBeVisible({ timeout: 30_000 });
    const level = () => a.getByTestId('capture-level-meter').getAttribute('data-level').then(Number);
    await expect.poll(level, { timeout: 15_000 }).toBeGreaterThan(0);
    await join(a);
    await join(b);
    await expectHearsRemote(b);
    await expectStillHearing(b, 'with capture running and A in the call');
    await expect(bar).toBeVisible();
    await expect.poll(level, { timeout: 15_000 }).toBeGreaterThan(0);
    await leaveCall(a);
    await expect(bar).toBeVisible();
    await expect.poll(level, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await liveTracks(a, 'audio'), 'capture still holds a live microphone track after the call left').toBeGreaterThan(0);
    await a.getByTestId('room-capture-bar-end').click();
  });

  test('9. call first, then capture: B keeps hearing A while A starts and stops the transcript', async ({ browser }) => {
    const a = await person(browser, userNamed(0));
    const b = await person(browser, userNamed(1));
    await join(a);
    await join(b);
    await expectHearsRemote(b);
    stats.transcriptsStarted += 1;
    await a.getByTestId('call-start-transcript').click();
    const bar = a.getByTestId('room-capture-bar');
    await expect(bar).toBeVisible({ timeout: 30_000 });
    await expect(remoteSpeaking(b).first()).toBeVisible({ timeout: 15_000 });
    await expectStillHearing(b, 'after the transcript started');
    await bar.getByTestId('room-capture-bar-end').click();
    await expect(bar).toHaveCount(0, { timeout: 30_000 });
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
      expect(await a.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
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
      await a.getByTestId('call-camera').click();
      await expect(a.getByTestId('call-camera')).toContainText('Turn camera off', { timeout: 15_000 });
      await expect(tileOfA.getByTestId('call-video')).toBeVisible({ timeout: 20_000 });
      await a.getByTestId('call-camera').click();
      await expect(tileOfA.getByTestId('call-video')).toHaveCount(0, { timeout: 15_000 });
      await expect(tileOfA.getByTestId('person-avatar')).toBeVisible({ timeout: 5_000 });
      await expect(tileOfA.getByText(name, { exact: true }), 'A\'s name is shown on A\'s tile with the camera off').toBeVisible({ timeout: 5_000 });
    });

    test('12. pausing capture during the call: A is not muted in the call and B keeps hearing A', async ({ browser }) => {
      const a = await person(browser, userNamed(0), undefined, { limits: true });
      const b = await person(browser, userNamed(1), undefined, { limits: true });
      const bar = await startTranscript(a);
      await meterMoves(a, 'before the call');
      await join(a);
      await join(b);
      await expectHearsRemote(b);
      await hearingNow(b, 'B', 'before the pause');
      await bar.getByRole('button', { name: 'Pause' }).click();
      await expect(bar.getByRole('button', { name: 'Resume' }), 'capture is paused').toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
      // The call: not muted on either side, A's speaking mark still reaches B, and sound keeps arriving, sampled three times.
      await expect(a.getByTestId('call-mute')).toContainText('Mute microphone');
      await expect(tileOfAOn(b)).toHaveAttribute('data-muted', 'false');
      await expect(remoteSpeaking(b).first()).toBeVisible({ timeout: 15_000 });
      for (const n of [1, 2, 3]) await hearingNow(b, 'B', `capture paused, sample ${n}`);
      await bar.getByRole('button', { name: 'Resume' }).click();
      await expect(bar.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 10_000 });
      await hearingNow(b, 'B', 'after resuming capture');
      await bar.getByTestId('room-capture-bar-end').click();
      await expect(bar).toHaveCount(0, { timeout: 30_000 });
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
      // Typed while capture is idle: once capture runs (in either tab) the chat id field locks.
      await a2.getByTestId('call-chat-id').fill(conv);
      const bar = await startTranscript(a);
      await meterMoves(a, 'capture running before the refusal');
      const captureTracks = await liveNow(a, 'A tab 1', 'audio');
      expect(captureTracks, 'capture holds a live microphone track').toBeGreaterThan(0);
      await a2.getByTestId('call-join').click();
      await expect(a2.getByTestId('call-failure')).toHaveText('[copy] The microphone was refused, so the call did not start.', { timeout: 30_000 });
      await expect(a2.getByTestId('call-status')).toHaveAttribute('data-status', 'failed');
      expect(await within(5_000, 'reading the refusal count', a2.evaluate(() => (window as unknown as { __p1688Refused: number }).__p1688Refused)), 'the refusal really was what the call met').toBeGreaterThan(0);
      // The first tab's capture: still showing, still running (Pause offered, not Resume), meter moving, same live tracks.
      await expect(bar).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Pause' })).toBeVisible();
      for (const n of [1, 2, 3]) {
        await meterMoves(a, `after the refusal, read ${n}`);
        await a.waitForTimeout(1_000);
      }
      expect(await liveNow(a, 'A tab 1', 'audio'), 'capture\'s microphone track count is unchanged').toBe(captureTracks);
      await bar.getByTestId('room-capture-bar-end').click();
      await expect(bar).toHaveCount(0, { timeout: 30_000 });
    });

    test('14. signing out with the camera on ends the call and releases the camera and the microphone', async ({ browser }) => {
      const a = await person(browser, userNamed(0), undefined, { limits: true });
      const b = await person(browser, userNamed(1), undefined, { limits: true });
      await join(a);
      await join(b);
      await a.getByTestId('call-camera').click();
      await expect(a.getByTestId('call-camera')).toContainText('Turn camera off', { timeout: 15_000 });
      await expect(tileOfAOn(b).getByTestId('call-video')).toBeVisible({ timeout: 20_000 });
      expect(await liveNow(a, 'A', 'video'), 'camera live before signing out').toBeGreaterThan(0);
      expect(await liveNow(a, 'A', 'audio'), 'microphone live before signing out').toBeGreaterThan(0);
      await signOutPage(a, 'A');
      endPerson(a);
      await expect(a.getByText('[copy] Sign in to use calls.')).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => liveNow(a, 'A', 'video'), { timeout: 10_000, message: 'every camera track ended after sign-out' }).toBe(0);
      await expect.poll(() => liveNow(a, 'A', 'audio'), { timeout: 10_000, message: 'every microphone track ended after sign-out' }).toBe(0);
      await expect(b.getByTestId('call-tile'), 'A left the call: B sees only its own tile').toHaveCount(1, { timeout: 20_000 });
    });

    test('15. a capture start abandoned during the call (sign-out while its room is being made), with the call left: no microphone stays open or opens later', async ({ browser }) => {
      // On this page the bar, and its Stop, appear only once a start has finished, so the one way a person abandons a
      // start here is signing out; signing out also takes them out of the call. The start is held at its last request.
      const a = await person(browser, userNamed(0), undefined, { limits: true });
      const b = await person(browser, userNamed(1), undefined, { limits: true });
      await join(a);
      await join(b);
      await expectHearsRemote(b);
      let reached!: () => void;
      const atRoomRequest = new Promise<void>((r) => { reached = r; });
      let release!: () => void;
      const released = new Promise<void>((r) => { release = r; });
      await a.route('**/rest/v1/rpc/enter_transcribe_room', async (route) => {
        reached();
        await released;
        await route.continue().catch(() => undefined);
      });
      const audioSoFar = await recordedNow(a, 'A', 'audio');
      stats.transcriptsStarted += 1;
      await a.getByTestId('call-start-transcript').click();
      await within(30_000, 'the capture start reaching its room request', atRoomRequest);
      await signOutPage(a, 'A');
      endPerson(a);
      await expect(a.getByText('[copy] Sign in to use calls.')).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => liveNow(a, 'A', 'audio'), { timeout: 10_000, message: 'no microphone track live after the call was left' }).toBe(0);
      release();
      // The abandoned start finishes in the background now: it must not open the microphone, now or a little later.
      await a.waitForTimeout(5_000);
      expect(await liveNow(a, 'A'), 'no live track 5 s after the held request went through').toBe(0);
      expect(await recordedNow(a, 'A', 'audio'), 'no microphone was opened or copied after the start was abandoned').toBe(audioSoFar);
      await expect(a.getByTestId('room-capture-bar')).toHaveCount(0);
      await expect(b.getByTestId('call-tile')).toHaveCount(1, { timeout: 20_000 });
      await a.unroute('**/rest/v1/rpc/enter_transcribe_room');
    });
  });

  // ---- founder decision B: the transcript itself, with a speaking stand-in microphone -------------------------------
  test.describe('speaking stand-in microphone', () => {
    test.use({ actionTimeout: 15_000, navigationTimeout: 60_000 });
    let speech: Browser | null = null;

    test.beforeAll(async ({ playwright }) => {
      if (!LIVE) return;
      const wav = writeSpeechWav();
      speech = await within(60_000, 'launching the speaking browser', playwright.chromium.launch({
        args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
      }));
    });

    test.afterAll(async () => {
      await speech?.close().catch(() => undefined);
    });

    const speaker = () => {
      if (!speech) throw new Error('the speaking browser did not launch');
      return speech;
    };

    test('S1. with A muted in the call, A\'s transcript keeps arriving', async ({ baseURL }) => {
      test.setTimeout(300_000);
      const a = await person(speaker(), userNamed(0), undefined, { limits: true, baseURL });
      const b = await person(speaker(), userNamed(1), undefined, { limits: true, baseURL });
      await a.getByTestId('call-chat-id').fill(conv);
      const prior = await roomIdsNow();
      const bar = await startTranscript(a);
      const room = await thisCasesRoom(prior);
      await meterMoves(a, 'before the call');
      await join(a);
      await join(b);
      await expectHearsRemote(b);
      await a.getByTestId('call-mute').click();
      await expect(tileOfAOn(b)).toHaveAttribute('data-muted', 'true', { timeout: 15_000 });
      await expect(remoteSpeaking(b)).toHaveCount(0, { timeout: 15_000 });
      // A slice is 13 s; after 30 s any slice that began before the mute has been written. Rows written from here on
      // that number 3 or more hold at least 2 slices recorded wholly while the call was muted.
      await a.waitForTimeout(30_000);
      const atBaseline = await rowsOf(room);
      await a.waitForTimeout(60_000);
      await expect(tileOfAOn(b), 'A is still muted at the end of the window').toHaveAttribute('data-muted', 'true');
      await expect(a.getByTestId('call-mute')).toContainText('Unmute microphone');
      const fresh = newRows(atBaseline, await rowsOf(room));
      console.log(`P1688 S1 rows before the window ${atBaseline.length}; new rows ${fresh.rows}, script words in them ${fresh.scriptWords}: "${clean(fresh.text).slice(0, 200)}"`);
      expect(fresh.rows, 'transcript rows written while the call was muted').toBeGreaterThanOrEqual(3);
      expect(fresh.scriptWords, 'script words in the rows written while muted').toBeGreaterThanOrEqual(30);
      await bar.getByTestId('room-capture-bar-end').click();
      await expect(bar).toHaveCount(0, { timeout: 30_000 });
    });

    test('S2. capture first, then join and leave the call: the meter keeps moving and the transcript text keeps arriving', async ({ baseURL }) => {
      test.setTimeout(360_000);
      const a = await person(speaker(), userNamed(0), undefined, { limits: true, baseURL });
      const b = await person(speaker(), userNamed(1), undefined, { limits: true, baseURL });
      await a.getByTestId('call-chat-id').fill(conv);
      const prior = await roomIdsNow();
      const bar = await startTranscript(a);
      const room = await thisCasesRoom(prior);
      await meterMoves(a, 'capture alone');
      await a.waitForTimeout(30_000);
      const beforeCall = await rowsOf(room);
      expect(beforeCall.length, 'rows written before the call').toBeGreaterThan(0);
      await join(a);
      await join(b);
      await expectHearsRemote(b);
      await meterMoves(a, 'in the call');
      await a.waitForTimeout(40_000);
      const inCall = newRows(beforeCall, await rowsOf(room));
      expect(inCall.rows, 'rows written while A was in the call').toBeGreaterThan(0);
      await leaveCall(a);
      await expect(bar).toBeVisible();
      await meterMoves(a, 'after leaving the call');
      // As in S1: after 30 s every slice recorded in the call has been written; 3 or more rows after that include at
      // least 2 recorded wholly after the call was left.
      await a.waitForTimeout(30_000);
      const atBaseline = await rowsOf(room);
      await a.waitForTimeout(60_000);
      await meterMoves(a, 'at the end');
      expect(await liveNow(a, 'A', 'audio'), 'capture still holds a live microphone track').toBeGreaterThan(0);
      const all = await rowsOf(room);
      const after = newRows(atBaseline, all);
      const whole = wordsFound(words(SCRIPT), words(all.map((r) => r.text).join(' ')));
      const scriptLen = words(SCRIPT).length;
      console.log(`P1688 S2 rows: before the call ${beforeCall.length}, in the call ${inCall.rows} (${inCall.scriptWords} script words), after leaving ${after.rows} (${after.scriptWords} script words); whole room ${all.length} rows, ${whole} of ${scriptLen} script words found`);
      expect(after.rows, 'rows written after the call was left').toBeGreaterThanOrEqual(3);
      expect(after.scriptWords, 'script words in the rows written after leaving').toBeGreaterThanOrEqual(30);
      expect(whole / scriptLen, 'share of the script\'s words in the room\'s transcript').toBeGreaterThanOrEqual(0.8);
      await bar.getByTestId('room-capture-bar-end').click();
      await expect(bar).toHaveCount(0, { timeout: 30_000 });
    });
  });
});
