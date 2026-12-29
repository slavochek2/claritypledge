/**
 * @file p1862-connection-bars.spec.ts
 * @description P1862: two simulated people in a real call on TEST. Both see bars for both, each sees only their own picture
 * mirrored, a real loss of packets on one side turns that person's bars weak on both screens and back again with nothing else
 * moving (P1957), and leaving hands Mixpanel one
 * `call_quality` event. Analytics run in production builds only, so the served wrapper is switched on for this page and
 * `window.mixpanel` is a stand-in: nothing is sent to Mixpanel. It spends real engine participant-minutes.
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1862-connection-bars.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { signIn, RUN } from './helpers/test-chat';
import { ROOM_CALL_COPY } from '../src/app/pages/chat/call/call-room-copy';

const SHOTS = 'test-results/p1862-shots';
test.use({
  trace: 'off', video: 'off', screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 300_000 });

type Tracked = { event: string; properties: Record<string, unknown> };
let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
const contexts: BrowserContext[] = [];

async function openAs(browser: Browser, user: TestUser, path: string): Promise<Page> {
  const context = await browser.newContext();
  contexts.push(context);
  await context.route(/mixpanel\.com|mxpnl\.com/, (r) => r.abort());
  await context.route(/\/src\/lib\/mixpanel\.ts/, async (r) => {
    const res = await r.fetch();
    const body = (await res.text()).replace('import.meta.env.PROD', 'true');
    await r.fulfill({ response: res, body });
  });
  await context.addInitScript(() => {
    const pcs: RTCPeerConnection[] = [];
    const Native = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Native { constructor(c?: RTCConfiguration) { super(c); pcs.push(this); } };
    (window as unknown as { __loss: () => Promise<number[]> }).__loss = async () => {
      const out: number[] = [];
      for (const pc of pcs) (await pc.getStats()).forEach((v: { type: string; fractionLost?: number }) => { if (v.type === 'remote-inbound-rtp') out.push(v.fractionLost ?? -1); });
      return out;
    };
    const w = window as unknown as { __tracked: unknown[]; mixpanel: unknown };
    w.__tracked = [];
    const stub = { track: (event: string, properties: unknown) => w.__tracked.push({ event, properties }), identify() {}, people: { set() {} }, reset() {}, init() {}, register() {} };
    Object.defineProperty(window, 'mixpanel', { get: () => stub, set: () => undefined });
  });
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

const tile = (p: Page, mine: boolean) => p.locator(`[data-testid="call-tile"]${mine ? '[data-local]' : ':not([data-local])'}`);
const rated = (p: Page, mine: boolean) => tile(p, mine).getByTestId('connection-bars');
/** The controls and the pictures' stage of a page: what a weak connection must not move (P1957). */
const places = (p: Page) => Promise.all(['chat-call-leave', 'call-duo'].map(async (id) => [id, await p.getByTestId(id).boundingBox()]));
const events = (p: Page) => p.evaluate(() => (window as unknown as { __tracked: Tracked[] }).__tracked.filter((e) => e.event === 'call_quality'));
const lose = (cdp: CDPSession, packetLoss: number) =>
  cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 1, downloadThroughput: -1, uploadThroughput: -1, packetLoss, packetQueueLength: 0 });

test.beforeAll(async () => {
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error('p1862: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  A = await createTestUser({ name: `Alexandra Konstantinopoulou-Weber ${RUN}` });
  B = await createTestUser({ name: `Ben ${RUN}` });
  org = await createTestOrganization({ name: `P1862 org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  const { data, error } = await (await signIn(A)).client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  conv = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  const on = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (on.error) throw new Error(`switch on: ${on.error.message}`);
  const allow = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (allow.error) throw new Error(`allow: ${allow.error.message}`);
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  const failures: string[] = [];
  const step = async (name: string, fn: () => PromiseLike<{ error: { message: string } | null } | undefined>) => {
    try {
      const r = await fn();
      if (r && r.error) failures.push(name);
    } catch {
      failures.push(name);
    }
  };
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (conv) {
    await step('end calls', () => supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null));
    await step('delete calls', () => supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv));
  }
  if (ids.length) await step('allow list', () => supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  if (conv) await step('dm chat', () => supabaseAdmin.from('chat_conversations').delete().eq('id', conv));
  if (org) {
    const { id } = org;
    await step('org chat', () => supabaseAdmin.from('chat_conversations').delete().eq('org_id', id));
    await step('org', () => supabaseAdmin.from('organization').delete().eq('id', id));
  }
  for (const u of [A, B]) if (u) await step('user', () => deleteTestUser(u.user.id));
  if (failures.length) throw new Error(`p1862 cleanup failed at: ${failures.join(', ')}`);
});

test('bars on both sides, own picture mirrored, a weak side seen on its bars and nothing moves, one quality event', async ({ browser }) => {
  const a = await openAs(browser, A, `/chats/c/${conv}`);
  const b = await openAs(browser, B, '/chats');
  await expect(b.getByTestId('chat-list')).toBeVisible({ timeout: 30_000 });
  // On before the call connects, and never all zeros (which switches emulation off): the browser applies loss only to
  // connections opened while it is emulating.
  const cdp = await a.context().newCDPSession(a);
  await cdp.send('Network.enable');
  await lose(cdp, 0);
  await a.getByTestId('chat-call-video').click({ timeout: 30_000 });
  await b.getByTestId('incoming-accept').click({ timeout: 45_000 });
  for (const p of [a, b]) await expect(p.getByTestId('call-screen')).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
  // A video call may already be starting B's camera: press only while the button offers to turn it on.
  for (const p of [a, b]) {
    const cam = p.getByTestId('chat-call-camera');
    await expect(async () => {
      if ((await cam.getAttribute('aria-label')) === ROOM_CALL_COPY.turnCameraOn) await cam.click();
      await expect(cam).toHaveAttribute('aria-label', ROOM_CALL_COPY.turnCameraOff, { timeout: 8_000 });
    }).toPass({ timeout: 40_000 });
  }

  for (const p of [a, b]) {
    for (const mine of [true, false]) {
      await expect(tile(p, mine).locator('video')).toBeVisible({ timeout: 45_000 });
      await expect(tile(p, mine).getByTestId('connection-bars')).toBeVisible({ timeout: 45_000 });
    }
    expect(await tile(p, true).locator('video').evaluate((v) => new DOMMatrix(getComputedStyle(v).transform).a * (parseFloat(getComputedStyle(v).scale) || 1))).toBe(-1);
    expect(await tile(p, false).locator('video').evaluate((v) => new DOMMatrix(getComputedStyle(v).transform).a * (parseFloat(getComputedStyle(v).scale) || 1))).toBe(1);
  }

  const good = new Map<number, unknown>();
  const shots = async (state: 'good' | 'weak') => {
    for (const [width, height] of [[1280, 800], [375, 700], [320, 700]] as const) {
      await b.setViewportSize({ width, height });
      await expect.poll(() => b.evaluate(() => window.innerWidth)).toBe(width);
      // P1857 round 11, D122: on a phone your own small picture has bars only while your own connection is weak; here it is not.
      if (width < 1024) await expect(tile(b, true).getByTestId('connection-bars'), `own bars at ${width}`).toHaveCount(0, { timeout: 10_000 });
      for (const mine of width < 1024 ? [false] : [true, false]) {
        // Polled: the stage is laid out again after a resize, and a tile has no box for that moment.
        await expect.poll(async () => {
          const t = await tile(b, mine).boundingBox();
          const bars = await tile(b, mine).getByTestId('connection-bars').boundingBox();
          return !!t && !!bars && bars.width > 0 && bars.x >= t.x && bars.x + bars.width <= t.x + t.width && bars.y + bars.height <= t.y + t.height;
        }, { timeout: 3_000, message: `bars inside the tile at ${width}` }).toBe(true);
      }
      expect(await b.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const leave = (await b.getByTestId('chat-call-leave').boundingBox())!;
      expect(leave.y + leave.height, `controls on screen at ${width}`).toBeLessThanOrEqual(height);
      if (state === 'good') good.set(width, await places(b));
      else expect(await places(b), `nothing moved at ${width}`).toEqual(good.get(width));
      await b.screenshot({ path: `${SHOTS}/${state}-${width}.png` });
    }
  };
  await shots('good');

  await lose(cdp, 45);
  // The set-up itself is checked first, so a simulation that does nothing is not read as missing bars.
  await expect.poll(() => a.evaluate(async () => Math.max(0, ...(await (window as unknown as { __loss: () => Promise<number[]> }).__loss()))),
    { timeout: 30_000, message: 'the browser is really losing packets' }).toBeGreaterThan(0.1);
  await expect(rated(a, true)).toHaveAttribute('data-quality', /poor|lost/, { timeout: 60_000 });
  await expect(rated(b, false)).toHaveAttribute('data-quality', /poor|lost/, { timeout: 60_000 });
  await shots('weak');
  // P1857 D122: the weak side's own small picture on a phone does show them, inside the picture.
  await a.setViewportSize({ width: 375, height: 700 });
  await expect(async () => {
    const [t, bars] = [await tile(a, true).boundingBox(), await tile(a, true).getByTestId('connection-bars').boundingBox({ timeout: 1_000 })];
    expect(!!t && !!bars && bars.y >= t.y && bars.x >= t.x && bars.x + bars.width <= t.x + t.width && bars.y + bars.height <= t.y + t.height).toBe(true);
  }).toPass({ timeout: 20_000 });
  await a.screenshot({ path: `${SHOTS}/own-weak-375.png` });
  await a.setViewportSize({ width: 1280, height: 800 });
  await a.screenshot({ path: `${SHOTS}/weak-own.png` });

  await lose(cdp, 0);
  await expect(rated(a, true)).toHaveAttribute('data-quality', /good|excellent/, { timeout: 90_000 });
  await expect(rated(b, false)).toHaveAttribute('data-quality', /good|excellent/, { timeout: 90_000 });

  expect(await events(a)).toHaveLength(0);
  await a.getByTestId('chat-call-leave').click();
  await expect.poll(async () => (await events(a)).length, { timeout: 15_000 }).toBe(1);
  const [event] = await events(a);
  console.log(`P1862 call_quality: ${JSON.stringify(event.properties)}`);
  const own = Object.fromEntries(Object.entries(event.properties).filter(([k]) => /_(s|avg|pct|ms)$/.test(k)));
  expect(Number(own.weak_s)).toBeGreaterThan(0);
  expect(Number(own.sent_fps_avg)).toBeGreaterThan(0);
  expect(Number(own.sent_loss_max_pct)).toBeGreaterThan(5);
  const text = JSON.stringify(event.properties);
  for (const secret of [conv, A.user.id, B.user.id, A.name, B.name]) expect(text).not.toContain(secret);
});

/** Runs in the page: what is wrong with the bars of each tile on screen. */
const faults = (onlyWeak: boolean) => [...document.querySelectorAll('[data-testid="call-tile"]')].flatMap((tile) => {
  const bars = tile.querySelector('[data-testid="connection-bars"]');
  const t = tile.getBoundingClientRect();
  if (!t.width) return [];
  // P1857 D87: on a phone during a round a picture has bars only while its connection is weak.
  if (!bars) return onlyWeak ? [] : ['no bars'];
  if (onlyWeak && !['poor', 'lost'].includes(bars.getAttribute('data-quality') ?? '')) return ['bars on a good connection during a round'];
  const b = bars.getBoundingClientRect();
  const out: string[] = [];
  if (b.width < 8 || b.left < t.left || b.right > t.right || b.bottom > t.bottom || b.top < t.top) out.push('outside its tile or squeezed');
  // Only what paints can cover: the role card sits in a see-through layer as large as the tile.
  for (const el of document.elementsFromPoint(b.left + b.width / 2, b.top + b.height / 2)) {
    if (bars.contains(el) || el.contains(bars)) break;
    const paints = ['VIDEO', 'IMG', 'svg', 'path'].includes(el.tagName) || !/^rgba\(.*, 0\)$|\/ 0\)$/.test(getComputedStyle(el).backgroundColor);
    if (paints) out.push(`covered by ${el.tagName} ${el.className}`);
  }
  return out;
});

test('layout: bars stay whole inside their tile, off the muted mark and the cards, idle and during a round', async ({ page }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const found: string[] = [];
  for (const [width, height] of [[1280, 800], [768, 1024], [375, 667], [320, 640]] as const) {
    for (const q of ['kind=dm&phase=before-yes', 'kind=dm&phase=active-round', 'tiles=6&phase=active-round', 'tiles=6&phase=cards-down']) {
      await page.setViewportSize({ width, height });
      await page.goto(`/tree/_gate/listening-game?${q}&video=1&bars=1`);
      await expect(page.getByTestId('connection-bars').first()).toBeVisible({ timeout: 30_000 });
      // The labels let the mouse through, so a hit test would report the tile behind them.
      await page.addStyleTag({ content: '* { pointer-events: auto !important; }' });
      await page.waitForTimeout(600); // the stage sizes itself after the first paint
      const bad = await page.evaluate(faults, width < 1024 && q.includes('active-round'));
      found.push(...bad.map((x) => `${width} ${q}: ${x}`));
      await page.screenshot({ path: `${SHOTS}/fixture-${q.replace(/[=&]/g, '-')}-${width}.png` });
    }
  }
  expect(found).toEqual([]);
  // Control: the same check does report a covered set of bars.
  await page.evaluate(() => {
    const cover = document.createElement('div');
    cover.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#000';
    document.body.append(cover);
  });
  expect((await page.evaluate(faults, false)).length).toBeGreaterThan(0);
});
