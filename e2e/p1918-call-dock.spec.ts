/**
 * @file p1918-call-dock.spec.ts
 * @description P1918 in a real call on TEST, two signed-in people: the call's buttons in one dock on a phone at every
 * moment (ringing, joining, in the call), the same size throughout, in a row exactly as tall as the row with words it
 * replaced; More while ringing; the incoming call's dock; a desktop's tray while ringing. Measured in a real browser at
 * the widths the spec names. Screenshots go to test-results/p1918-shots (git-ignored) for the visual check.
 *
 * Run: npx playwright test --project=chromium e2e/p1918-call-dock.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { signIn, RUN } from './helpers/test-chat';
import { CALL_SCREEN_COPY } from '../src/app/pages/chat/call/call-screen-copy';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
// Another run on this machine empties test-results when it starts; P1918_SHOTS keeps the pictures somewhere else.
const SHOTS = process.env.P1918_SHOTS || 'test-results/p1918-shots';
const DESKTOP = { width: 1280, height: 720 };
const STEP = 20_000;

/** A phone's widths from the spec, with the button's size and the row's height at each (today's row heights). */
const PHONES = [
  { name: '320x568', width: 320, height: 568, button: 44, row: 82 },
  { name: '360x740', width: 360, height: 740, button: 48, row: 86 },
  { name: '375x667', width: 375, height: 667, button: 48, row: 86 },
  { name: '384x643', width: 384, height: 643, button: 48, row: 86 },
  { name: '390x844', width: 390, height: 844, button: 48, row: 86 },
  { name: '768x1024', width: 768, height: 1024, button: 56, row: 94 },
] as const;
const SIDEWAYS = { name: '667x375', width: 667, height: 375, button: 56 };

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  actionTimeout: 20_000,
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let dm = '';
let pageA: Page;
let pageB: Page;
let browserRef: Browser;
const contexts: BrowserContext[] = [];
const crashes: string[] = [];

const screen = (p: Page) => p.getByTestId('call-screen');

async function openAs(user: TestUser, path: string, viewport: { width: number; height: number }): Promise<Page> {
  const context = await browserRef.newContext({ viewport });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => crashes.push(e.message.slice(0, 200)));
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

let shotNo = 0;
async function shot(page: Page, name: string) {
  shotNo += 1;
  await page.waitForTimeout(450); // let the fades (300 ms) and colour transitions settle so the picture shows the resting state
  await page.screenshot({ path: `${SHOTS}/${String(shotNo).padStart(2, '0')}-${name}.png` });
}

interface DockBox { buttons: number[]; ids: string[]; left: number; right: number; row: number; under: number; words: string }

/** The dock as it is drawn: each button's size, the room either side, the row's height, the room under the dock. */
function measure(page: Page, bar: string): Promise<DockBox> {
  return page.getByTestId(bar).evaluate((row) => {
    const dock = row.querySelector('[data-testid="call-dock"]') as HTMLElement;
    const d = dock.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const buttons = [...dock.querySelectorAll('button')];
    return {
      buttons: buttons.map((b) => Math.round(b.getBoundingClientRect().width)),
      ids: buttons.map((b) => b.getAttribute('data-testid') ?? ''),
      left: Math.round(d.left),
      right: Math.round(window.innerWidth - d.right),
      row: Math.round(r.height),
      under: Math.round(window.innerHeight - d.bottom),
      words: dock.textContent ?? '',
    };
  });
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1918: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B] = await Promise.all(['Ada', 'Ben'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  org = await createTestOrganization({ name: `P1918 org ${RUN}` });
  for (const u of [A, B]) await createTestMembership(org.id, u.user.id);
  const sa = await signIn(A);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  dm = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', dm);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([A, B].map((u) => ({ user_id: u.user.id })));
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (dm) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', dm).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', dm);
    await supabaseAdmin.from('chat_conversations').delete().eq('id', dm);
  }
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const id of ids) await deleteTestUser(id).catch(() => undefined);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of contexts.entries()) {
    for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/failed-page-${i}.png` }).catch(() => undefined);
  }
});

test('smoke, D1 to D3: a phone\'s ringing screen has four buttons of the call\'s size in one dock, at every width', async () => {
  pageA = await openAs(A, `/chats/c/${dm}`, PHONES[4]);
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 60_000 });
  await pageA.getByTestId('chat-call-control').click();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'ringing', { timeout: STEP });
  await expect(pageA.getByTestId('call-rings')).toBeVisible();

  for (const phone of PHONES) {
    await pageA.setViewportSize(phone);
    await expect.poll(async () => (await measure(pageA, 'call-ringing-bar')).buttons, { timeout: STEP }).toEqual([phone.button, phone.button, phone.button, phone.button]);
    const m = await measure(pageA, 'call-ringing-bar');
    expect(m.ids, phone.name).toEqual(['call-mute', 'call-camera', 'device-menu-all', 'call-cancel']);
    expect(m.words, phone.name).toBe('');
    expect(m.row, phone.name).toBe(phone.row);
    expect(m.under, phone.name).toBe(12);
    expect(Math.min(m.left, m.right), phone.name).toBeGreaterThanOrEqual(12);
    expect(Math.abs(m.left - m.right), phone.name).toBeLessThanOrEqual(1);
    await shot(pageA, `phone-${phone.name}-ringing`);
  }

  // The camera on while it rings (the browser's test camera): the same dock, the same sizes, in the same place.
  const off = await measure(pageA, 'call-ringing-bar');
  await pageA.getByTestId('call-camera').click();
  await expect(pageA.getByTestId('call-camera')).toHaveAccessibleName('Turn camera off', { timeout: STEP });
  expect(await measure(pageA, 'call-ringing-bar')).toEqual(off);
  await shot(pageA, `phone-${PHONES[PHONES.length - 1].name}-ringing-camera-on`);
  await pageA.getByTestId('call-camera').click();
  await expect(pageA.getByTestId('call-camera')).toHaveAccessibleName('Turn camera on', { timeout: STEP });
  await expect(pageA.getByTestId('call-rings')).toBeVisible({ timeout: STEP });

  // Reduced motion: the rings stand still at their resting strength and nothing fades in.
  await pageA.emulateMedia({ reducedMotion: 'reduce' });
  const ring = pageA.getByTestId('call-rings').locator('.call-ring').first();
  const drawn = (el: Element) => { const s = getComputedStyle(el); return { animation: s.animationName, opacity: s.opacity }; };
  await expect.poll(() => ring.evaluate(drawn), { timeout: STEP }).toEqual({ animation: 'none', opacity: '0.18' });
  expect(await pageA.locator('.call-fade-in').first().evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await pageA.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(async () => (await ring.evaluate(drawn)).animation, { timeout: STEP }).toBe('call-ring-wave');

  // Held sideways: no rings, a lower row, the same buttons.
  await pageA.setViewportSize(SIDEWAYS);
  await expect(pageA.getByTestId('call-rings')).toBeHidden();
  const low = await measure(pageA, 'call-ringing-bar');
  expect(low.buttons).toEqual([56, 56, 56, 56]);
  expect(low.row).toBe(76);
  await shot(pageA, `phone-${SIDEWAYS.name}-ringing`);

  // A desktop, still ringing: the call's tray with words and arrows, and no More.
  await pageA.setViewportSize(DESKTOP);
  const ringing = pageA.getByTestId('call-ringing-bar');
  await expect(ringing.getByTestId('device-menu-mic')).toBeVisible({ timeout: STEP });
  await expect(ringing.getByTestId('device-menu-cam')).toBeVisible();
  await expect(ringing.getByTestId('device-menu-all')).toHaveCount(0);
  await expect(pageA.getByTestId('call-dock')).toHaveCount(0);
  await expect(ringing).toHaveText('MuteCameraCancel');
  expect(await ringing.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(38, 38, 38)');
  await shot(pageA, 'desktop-1280-ringing');
  await pageA.setViewportSize({ width: 1440, height: 900 });
  await shot(pageA, 'desktop-1440-ringing');
  await pageA.setViewportSize(PHONES[4]);
  await expect(pageA.getByTestId('call-dock')).toBeVisible({ timeout: STEP });
  expect(crashes).toEqual([]);
});

test('D3: More opens the device lists while it rings', async () => {
  await pageA.setViewportSize(PHONES[4]);
  await pageA.getByTestId('device-menu-all').click();
  await expect(pageA.getByTestId('device-menu')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('call-sheet-more')).toHaveCount(0);
  await shot(pageA, 'phone-390x844-ringing-more-open');
});

test('D4: a phone\'s incoming call has Decline and Accept in a dock near the bottom edge', async () => {
  pageB = await openAs(B, '/chats', PHONES[4]);
  const card = pageB.getByTestId('incoming-call');
  await expect(card).toBeVisible({ timeout: 45_000 });
  const dock = pageB.getByTestId('incoming-call-dock');
  for (const phone of [PHONES[4], PHONES[0]]) {
    await pageB.setViewportSize(phone);
    await expect.poll(async () => Math.round((await dock.boundingBox())!.width), { timeout: STEP }).toBe(272);
    const box = (await dock.boundingBox())!;
    expect(Math.round(phone.height - (box.y + box.height)), phone.name).toBe(28);
    // Centred in the screen it stands on. (Measured against the card, not the window: a desktop browser at a phone's
    // width draws the page's scrollbar beside it, which a phone does not.)
    const shell = (await card.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - (shell.x + shell.width / 2)), phone.name).toBeLessThanOrEqual(1);
    for (const id of ['incoming-decline', 'incoming-accept']) {
      const b = (await pageB.getByTestId(id).boundingBox())!;
      expect(Math.round(b.width), `${phone.name} ${id}`).toBe(64);
      expect(b.y, `${phone.name} ${id}`).toBeGreaterThan(box.y);
    }
    await expect(pageB.getByTestId('incoming-accept')).toHaveAttribute('data-primary-action', 'accept-call');
    await expect(card.getByTestId('call-rings')).toBeVisible();
    // The waves grow to 1.5 times the picture and stop short of the name under it (founder's test: rings crossed it).
    const picture = (await card.getByTestId('call-rings').boundingBox())!;
    const nameTop = (await card.locator('#incoming-call-name').boundingBox())!.y;
    const widest = await card.locator('.call-ring').first().evaluate((el) => {
      const frames = (el.getAnimations()[0].effect as KeyframeEffect).getKeyframes();
      return Math.max(...frames.map((f) => Number(/scale\(([\d.]+)\)/.exec(String(f.transform))?.[1])));
    });
    expect(widest, phone.name).toBe(1.5);
    expect(picture.y + picture.height / 2 + (picture.height * widest) / 2, `${phone.name}: waves end above the name`).toBeLessThan(nameTop);
    await shot(pageB, `phone-${phone.name}-incoming`);
  }
  // Held sideways: one centred column with smaller buttons, everything inside the screen.
  await pageB.setViewportSize(SIDEWAYS);
  await expect.poll(async () => Math.round((await pageB.getByTestId('incoming-accept').boundingBox())!.width), { timeout: STEP }).toBe(56);
  const low = (await dock.boundingBox())!;
  expect(low.y + low.height).toBeLessThanOrEqual(SIDEWAYS.height);
  await expect(card.getByTestId('call-rings')).toBeHidden();
  await shot(pageB, `phone-${SIDEWAYS.name}-incoming`);
  // A desktop's card keeps its two loose buttons.
  await pageB.setViewportSize(DESKTOP);
  await expect.poll(async () => Math.round((await pageB.getByTestId('incoming-accept').boundingBox())!.width), { timeout: STEP }).toBe(56);
  expect(await dock.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await shot(pageB, 'desktop-incoming');
  await pageB.setViewportSize(PHONES[4]);
});

test('D6: answered, the buttons keep their size and their row, Chat arrives, and nothing opens by itself', async () => {
  // More's lists are still open on the caller's screen when the call is answered.
  await expect(pageA.getByTestId('device-menu')).toBeVisible();
  await pageB.setViewportSize(PHONES[4]);
  // Both phones are held at joining (the pass each needs to connect waits), so the dock is measured there and not by luck.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const waiting = new Set<Page>();
  for (const p of [pageA, pageB]) {
    await p.route('**/functions/v1/call-pass', async (route) => {
      if (route.request().method() === 'POST') {
        waiting.add(p);
        await held;
      }
      await route.continue();
    });
  }
  // The question "is it being recorded" is held too, for a second: no frame may show the page under the call meanwhile.
  for (const p of [pageA, pageB]) {
    await p.route('**/rpc/get_call_recording_live*', async (route) => {
      await new Promise((r) => { setTimeout(r, 1000); });
      await route.continue().catch(() => undefined); // the page may be done with it
    });
    await p.evaluate(() => {
      const w = window as unknown as { bareFrames: number; frames: number };
      w.bareFrames = 0;
      w.frames = 0;
      const look = () => {
        w.frames += 1;
        if (!document.querySelector('[data-testid="incoming-call"], [data-testid="call-screen"]')) w.bareFrames += 1;
        requestAnimationFrame(look);
      };
      look();
    });
  }
  try {
    await pageB.getByTestId('incoming-accept').click();
    for (const [name, p] of [['caller', pageA], ['callee', pageB]] as const) {
      await expect.poll(() => waiting.has(p), { timeout: 60_000, message: `${name} asked for its pass` }).toBe(true);
      await expect(screen(p), name).toHaveAttribute('data-mode', 'connecting', { timeout: STEP });
      const m = await measure(p, 'call-controls-bar');
      expect(m.ids, name).toEqual(['chat-call-mute', 'chat-call-camera', 'call-chat', 'call-more', 'chat-call-leave']);
      expect(m.buttons, name).toEqual(Array(5).fill(PHONES[4].button));
      expect(m.row, name).toBe(PHONES[4].row);
      expect(m.under, name).toBe(12);
      expect(m.words, name).toBe('');
      await shot(p, `phone-390x844-joining-${name}`);
      await expect(screen(p), name).toHaveAttribute('data-mode', 'connecting'); // still joining after the picture
    }
  } finally {
    release();
  }
  for (const p of [pageA, pageB]) {
    await expect(screen(p)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
    await expect(p.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
    await p.unroute('**/functions/v1/call-pass');
  }
  for (const [name, p] of [['caller', pageA], ['callee', pageB]] as const) {
    const seen = await p.evaluate(() => { const w = window as unknown as { bareFrames: number; frames: number }; return { bare: w.bareFrames, frames: w.frames }; });
    expect(seen.frames, `${name}: frames were watched`).toBeGreaterThan(30);
    expect(seen.bare, `${name}: frames with the chat showing between the ring and the call`).toBe(0);
    await p.unroute('**/rpc/get_call_recording_live*');
  }
  await expect(pageA.getByTestId('device-menu')).toHaveCount(0);
  await expect(pageA.getByTestId('call-sheet-more')).toHaveCount(0);

  for (const phone of PHONES) {
    await pageA.setViewportSize(phone);
    await expect.poll(async () => (await measure(pageA, 'call-controls-bar')).buttons, { timeout: STEP }).toEqual(Array(5).fill(phone.button));
    const m = await measure(pageA, 'call-controls-bar');
    expect(m.ids, phone.name).toEqual(['chat-call-mute', 'chat-call-camera', 'call-chat', 'call-more', 'chat-call-leave']);
    expect(m.words, phone.name).toBe('');
    expect(m.row, phone.name).toBe(phone.row);
    expect(m.under, phone.name).toBe(12);
    expect(Math.min(m.left, m.right), phone.name).toBeGreaterThanOrEqual(12);
    await shot(pageA, `phone-${phone.name}-in-call`);
  }
  await pageA.setViewportSize(SIDEWAYS);
  await expect.poll(async () => (await measure(pageA, 'call-controls-bar')).row, { timeout: STEP }).toBe(76);
  await shot(pageA, `phone-${SIDEWAYS.name}-in-call`);

  // More in the call is still the call's own sheet.
  await pageA.setViewportSize(PHONES[4]);
  await pageA.getByTestId('call-more').click();
  await expect(pageA.getByTestId('call-sheet-more')).toBeVisible({ timeout: STEP });
  await shot(pageA, 'phone-390x844-in-call-more-open');
  await pageA.keyboard.press('Escape');
  expect(crashes).toEqual([]);
});

test('a desktop in the call: the tray with words and arrows', async () => {
  await pageA.setViewportSize(DESKTOP);
  const tray = pageA.getByTestId('call-controls-bar');
  await expect(tray.getByTestId('device-menu-mic')).toBeVisible({ timeout: STEP });
  await expect(tray).toContainText('Chat');
  await expect(pageA.getByTestId('call-dock')).toHaveCount(0);
  // Changed (P1920 D1): this is a one-on-one call, whose red button reads End call. Review round 8 (Codex 1): the word
  // read is the one drawn under the red button itself, visible and not cut off, at each desktop width shot here.
  const endWord = () => pageA.evaluate(() => {
    const button = document.querySelector('[data-testid="call-controls-bar"] [data-testid="chat-call-leave"]');
    const span = button?.parentElement?.lastElementChild as HTMLElement | null | undefined;
    if (!span || span === button) return null;
    return { text: span.textContent, shown: span.offsetWidth > 0 && span.offsetHeight > 0, clipped: span.scrollWidth > span.clientWidth };
  });
  const endCall = { text: CALL_SCREEN_COPY.endCall, shown: true, clipped: false };
  await expect.poll(endWord, { message: 'the red button at 1280', timeout: STEP }).toEqual(endCall);
  await shot(pageA, 'desktop-1280-in-call');
  await pageA.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(endWord, { message: 'the red button at 1024', timeout: STEP }).toEqual(endCall);
  await shot(pageA, 'desktop-1024-in-call');
  await pageA.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(endWord, { message: 'the red button at 1440', timeout: STEP }).toEqual(endCall);
  await shot(pageA, 'desktop-1440-in-call');
  expect(crashes).toEqual([]);
});

// The call's own column over fake people (the gate fixture): states a two-person run cannot reach on demand.
test('the dock under the call\'s other states: camera on, unread messages, a watcher\'s round, controls hidden', async () => {
  const states = [
    { name: 'camera-on', query: 'phase=cards-down&kind=dm&video=faces&clarify=1' },
    { name: 'chat-count', query: 'phase=cards-down&kind=dm&video=1&unread=3' },
    { name: 'watcher-round', query: 'phase=watcher-thread&video=1' },
  ];
  for (const phone of [PHONES[0], PHONES[4]]) {
    const context = await browserRef.newContext({ viewport: { width: phone.width, height: phone.height }, hasTouch: true, isMobile: true });
    contexts.push(context);
    const page = await context.newPage();
    page.on('pageerror', (e) => crashes.push(e.message.slice(0, 200)));
    for (const state of states) {
      await page.goto(`/tree/_gate/listening-game?${state.query}`);
      await expect(page.getByTestId('call-column')).toHaveAttribute('data-controls', 'shown', { timeout: 60_000 });
      await expect.poll(async () => (await measure(page, 'call-controls-bar')).row, { timeout: STEP }).toBe(phone.row);
      // The fixture's messages arrive a moment after the page; the count is the dock's only text.
      await expect.poll(async () => (await measure(page, 'call-controls-bar')).words, { timeout: STEP, message: `${state.name} ${phone.name}` }).toBe(state.name === 'chat-count' ? '3' : '');
      const m = await measure(page, 'call-controls-bar');
      expect(m.buttons.every((b) => b === phone.button), `${state.name} ${phone.name}`).toBe(true);
      expect(m.under, `${state.name} ${phone.name}`).toBe(12);
      await shot(page, `phone-${phone.name}-fixture-${state.name}`);
    }
    // A tap on the pictures hides the dock with the other controls; the next brings it back to the same place.
    await page.goto(`/tree/_gate/listening-game?${states[0].query}`);
    await expect(page.getByTestId('call-column')).toHaveAttribute('data-controls', 'shown', { timeout: 60_000 });
    const before = await measure(page, 'call-controls-bar');
    // What was there before comes back at once: no fade starts again on Chat or anything else in the row.
    await page.evaluate(() => {
      const w = window as unknown as { fades: number };
      w.fades = 0;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...a) { w.fades += 1; return animate.apply(this, a); };
      document.addEventListener('animationstart', (e) => { if (e.animationName.startsWith('call-')) w.fades += 1; });
    });
    const box = (await page.locator('main').boundingBox())!;
    await page.touchscreen.tap(box.x + box.width * 0.4, box.y + box.height * 0.55);
    await expect(page.getByTestId('call-column')).toHaveAttribute('data-controls', 'hidden', { timeout: STEP });
    await expect(page.getByTestId('call-controls-bar')).toBeHidden();
    await shot(page, `phone-${phone.name}-fixture-controls-hidden`);
    await page.touchscreen.tap(box.x + box.width * 0.4, box.y + box.height * 0.55);
    await expect(page.getByTestId('call-column')).toHaveAttribute('data-controls', 'shown', { timeout: STEP });
    expect(await measure(page, 'call-controls-bar')).toEqual(before);
    await page.waitForTimeout(300); // a fade that starts again says so a frame later
    expect(await page.evaluate(() => (window as unknown as { fades: number }).fades), `${phone.name} fades again`).toBe(0);
  }
  expect(crashes).toEqual([]);
});
