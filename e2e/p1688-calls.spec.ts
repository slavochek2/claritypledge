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

  async function person(browser: Browser, user: TestUser, size = { width: 1280, height: 800 }): Promise<Page> {
    const context = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: size });
    contexts.push(context);
    await context.addInitScript(installProbe);
    const page = await context.newPage();
    pages.push(page);
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(clean(m.text())); });
    page.on('pageerror', (e) => { consoleErrors.push(`pageerror: ${clean(e.message)}`); });
    page.on('request', (r) => {
      const u = r.url();
      if (u.includes('/functions/v1/call-pass')) stats.passRequests += 1;
      if (u.includes('/auth/v1/token')) stats.tokenRequests += 1;
    });
    await setTestSession(page, user.email);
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
});
