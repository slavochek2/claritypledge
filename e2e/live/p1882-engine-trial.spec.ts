/**
 * @file p1882-engine-trial.spec.ts
 * @description P1882: does this LiveKit server carry our calls? Two real browsers on the development call page
 * (/tree/calls) run the app's own call code against the ONE engine named on the command, and TEST's functions container
 * sends the seven room calls `call-pass` uses. Nothing on shared TEST is switched.
 *
 *   npm run test:e2e:engine          our own server
 *   npm run test:e2e:engine-cloud    LiveKit Cloud's TEST project, before a change to calls is released (~6 minutes spent)
 *
 * How: the page's `call-pass` request is answered here, with a pass signed by that engine's TEST key through the same
 * code `call-pass` uses (token.ts). So this proves the engine, not our `call-pass` path, the database's rules or the
 * sweep: the ordinary call specs do that. The room name starts with TRIAL_PREFIX, outside the prefix our sweep owns,
 * because the sweep deletes rooms it does not know.
 *
 * It fails if the real `call-pass` answered even once, if a call socket went to any other host, or (our own server) if
 * media came from another address. Passes and keys never reach the output.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from '../helpers/test-user';
import { within } from '../helpers/p1688-proof';
import { roomCalls, type RoomCallStep } from '../helpers/p1882-room-calls';
import { makeEngine } from '../../supabase/functions/call-pass/engine';
import { callRoomPrefix } from '../../supabase/functions/call-pass/handler';
import { mintCallToken } from '../../supabase/functions/call-pass/token';
import { CALL_COPY } from '../../src/app/tree/calls/call-copy';
import { readEngine, SELF_IP } from '../../scripts/lib/p1882-engine.mjs';

const RUN = randomUUID().slice(0, 8);
const TRIAL_PREFIX = 'p1882-trial-';
const MARK = 'x-p1882-trial';
const nowS = () => Math.floor(Date.now() / 1000);

test.use({
  trace: 'off', video: 'off', screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});

interface Seen { pairs: { local: string; remote: string }[]; audioPackets: number; audioEnergy: number; videoFrames: number }

test.describe('P1882 engine trial', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });
  const engine = readEngine();
  const api = makeEngine(engine, nowS);
  const users: TestUser[] = [];
  const contexts: BrowserContext[] = [];
  const rooms: string[] = [];
  const problems: string[] = [];
  /** Pages that opened a call socket. */
  const sockets = new Set<Page>();
  let joinedAt: number[] = [];
  let participantSeconds = 0;

  test.beforeAll(async () => {
    expect([callRoomPrefix('test'), callRoomPrefix('live')].some((p) => TRIAL_PREFIX.startsWith(p)), 'the trial room is outside our sweep').toBe(false);
    for (const label of ['A', 'B']) users.push(await within(30_000, `creating test user ${label}`, createTestUser({ name: `Trial${label} ${RUN}` })));
  });

  test.afterEach(async () => {
    const left = Date.now();
    await Promise.all(contexts.splice(0).map((c) => within(30_000, 'closing a browser', c.close()).catch((e: Error) => problems.push(e.message))));
    participantSeconds += joinedAt.reduce((sum, at) => sum + (left - at) / 1000, 0);
    joinedAt = [];
    // Always, also after a failure: a room left behind would keep counting.
    for (const room of rooms.splice(0)) await api.deleteRoom(room).catch((e: Error) => problems.push(`deleting the trial room: ${e.message}`));
    expect(problems.splice(0), 'the real call-pass, another host, or a failed clean-up').toEqual([]);
  });

  test.afterAll(async () => {
    const failed: string[] = [];
    for (const u of users) await within(30_000, 'deleting a test user', deleteTestUser(u.user.id)).catch((e: Error) => failed.push(e.message));
    const left = await api.listRooms(TRIAL_PREFIX + RUN).catch((e: Error) => [`not read: ${e.message}`]);
    console.log(`P1882 TRIAL ${JSON.stringify({ engine: engine.engine, participantMinutes: Math.round(participantSeconds / 6) / 10, roomsLeft: left.length })}`);
    expect({ failed, roomsLeft: left }).toEqual({ failed: [], roomsLeft: [] });
  });

  async function person(browser: Browser, user: TestUser, room: string): Promise<Page> {
    const context = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    contexts.push(context);
    await context.addInitScript(() => {
      const w = window as unknown as { __pcs: RTCPeerConnection[] };
      w.__pcs = [];
      const Orig = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Orig {
        constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) { super(...args); w.__pcs.push(this); }
      };
    });
    const page = await context.newPage();
    await page.route('**/functions/v1/call-pass', async (route) => {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': MARK };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { ...cors, [MARK]: '1' } });
      const token = await mintCallToken({
        apiKey: engine.apiKey, apiSecret: engine.apiSecret, identity: user.user.id, name: user.name, room,
        now: nowS(), attributes: { session: randomUUID() },
      });
      return route.fulfill({ status: 200, headers: { ...cors, [MARK]: '1', 'content-type': 'application/json' }, body: JSON.stringify({ token, url: engine.url, share: false }) });
    });
    page.on('response', (r) => {
      if (r.url().includes('/functions/v1/call-pass') && r.headers()[MARK] !== '1') problems.push('the real call-pass was reached');
    });
    page.on('websocket', (ws) => {
      const u = new URL(ws.url());
      if (!u.pathname.startsWith('/rtc')) return;
      // LiveKit Cloud may move a person to a region host of the same service; our own server has one address.
      const ok = u.hostname === engine.host || (engine.engine === 'cloud' && u.hostname.endsWith('.livekit.cloud'));
      if (!ok) problems.push('a call socket went to another host');
      sockets.add(page);
    });
    await setTestSession(page, user.email);
    await page.goto('/tree/calls');
    await expect(page.getByTestId('call-chat-id')).toBeVisible({ timeout: 30_000 });
    return page;
  }
  async function join(page: Page, relay = false) {
    await page.getByTestId('call-chat-id').fill(randomUUID());
    if (relay) await page.getByTestId('call-relay').click();
    await page.getByTestId('call-join').click();
    await expect(page.getByTestId('call-status')).toHaveAttribute('data-status', 'in-call', { timeout: 40_000 });
    joinedAt.push(Date.now());
    expect(sockets.has(page), 'this page opened a call socket to the engine').toBe(true);
  }

  /** The browser's own statistics: the pairs media really uses, and what has arrived. */
  const seen = (page: Page) => within(15_000, 'reading call statistics', page.evaluate(async () => {
    const out = { pairs: [] as { local: string; remote: string }[], audioPackets: 0, audioEnergy: 0, videoFrames: 0 };
    for (const pc of (window as unknown as { __pcs: RTCPeerConnection[] }).__pcs) {
      if (pc.connectionState === 'closed') continue;
      const report = await pc.getStats();
      for (const r of report.values()) {
        if (r.type === 'transport' && r.selectedCandidatePairId) {
          const pair = report.get(r.selectedCandidatePairId);
          out.pairs.push({ local: report.get(pair.localCandidateId)?.candidateType ?? '?', remote: report.get(pair.remoteCandidateId)?.address ?? '?' });
        }
        if (r.type === 'inbound-rtp' && r.kind === 'audio') { out.audioPackets += r.packetsReceived ?? 0; out.audioEnergy += r.totalAudioEnergy ?? 0; }
        if (r.type === 'inbound-rtp' && r.kind === 'video') out.videoFrames += r.framesDecoded ?? 0;
      }
    }
    return out;
  })) as Promise<Seen>;

  /** Each hears and sees the other: sound energy and decoded camera frames both grow over 3 s. */
  async function bothHearAndSee(pages: Page[], relay: boolean) {
    for (const p of pages) await p.getByTestId('call-camera').click();
    for (const [i, p] of pages.entries()) {
      const who = 'AB'[i];
      await expect(p.getByTestId('call-tile')).toHaveCount(2, { timeout: 15_000 });
      await expect.poll(async () => { const s = await seen(p); return s.audioEnergy > 0 && s.videoFrames > 0; }, { timeout: 25_000, message: `${who} receives sound and video` }).toBe(true);
    }
    const before = await Promise.all(pages.map(seen));
    await pages[0].waitForTimeout(3_000);
    const after = await Promise.all(pages.map(seen));
    for (const [i, s] of after.entries()) {
      const who = 'AB'[i];
      console.log(`P1882 MEDIA ${who} ${JSON.stringify({ paths: s.pairs.map((x) => x.local), packets: s.audioPackets - before[i].audioPackets, frames: s.videoFrames - before[i].videoFrames })}`);
      expect(s.audioEnergy, `${who} still hears the other`).toBeGreaterThan(before[i].audioEnergy);
      expect(s.videoFrames, `${who} still sees the other`).toBeGreaterThan(before[i].videoFrames);
      expect(s.pairs.length, `${who} has a media path`).toBeGreaterThan(0);
      if (relay) expect(s.pairs.map((x) => x.local), `${who}'s every path is a relay`).toEqual(s.pairs.map(() => 'relay'));
      if (engine.engine === 'self') expect(s.pairs.map((x) => x.remote), `${who}'s media comes from our server`).toEqual(s.pairs.map(() => SELF_IP));
    }
  }

  const report = (steps: RoomCallStep[]) => {
    for (const s of steps) console.log(`P1882 ROOM CALL ${s.call}: ${s.ok ? 'ok' : 'FAILED'}, ${s.ms} ms, ${s.saw ?? s.error}`);
    return steps.filter((s) => !s.ok).map((s) => s.call);
  };

  test('two people join, hear and see each other, and leave', async ({ browser }) => {
    const room = `${TRIAL_PREFIX}${RUN}-direct`;
    rooms.push(room);
    const [a, b] = await Promise.all(users.map((u) => person(browser, u, room)));
    await Promise.all([join(a), join(b)]);
    await bothHearAndSee([a, b], false);
    await a.getByTestId('call-leave').click();
    await expect(a.getByTestId('call-status')).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });
    await expect(b.getByTestId('call-tile')).toHaveCount(1, { timeout: 15_000 });
    await b.getByTestId('call-leave').click();
    await expect(b.getByTestId('call-status')).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });
  });

  test('a forced-relay call works, and the seven room calls act on it from the functions container', async ({ browser }) => {
    const room = `${TRIAL_PREFIX}${RUN}-relay`;
    rooms.push(room);
    // Pages first: they cost nothing until they join.
    const [a, b] = await Promise.all(users.map((u) => person(browser, u, room)));
    expect(report(await roomCalls(engine, { phase: 'create', room })), 'room calls that failed').toEqual([]);
    await Promise.all([join(a, true), join(b, true)]);
    await bothHearAndSee([a, b], true);
    const acted = report(await roomCalls(engine, { phase: 'act', room, a: users[0].user.id, b: users[1].user.id }));
    expect(acted, 'room calls that failed').toEqual([]);
    // What each person saw: the app reads these reasons from the engine's own disconnect message.
    await expect(a.getByTestId('call-failure')).toHaveText(CALL_COPY.failures.removed, { timeout: 15_000 });
    await expect(b.getByTestId('call-failure')).toHaveText(CALL_COPY.failures.ended, { timeout: 15_000 });
  });
});
