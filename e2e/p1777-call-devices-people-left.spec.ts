/**
 * @file p1777-call-devices-people-left.spec.ts
 * @description P1777: in a real group call between two people on TEST, against the real call engine:
 * - device choice: the microphone menu lists Chromium's stand-in microphones, a switch keeps the other person hearing
 *   sound within 3 seconds, a muted person stays muted, and choosing a camera while it is off keeps it off;
 * - the people list: both people, search, a profile link opening in this window while the call goes on (P1937);
 * - after Leave: "You left the call" with Rejoin, no microphone or camera held, and Rejoin returns to the same call.
 * Chromium's fake devices are the people's microphones and cameras. It spends real engine participant-minutes.
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1777-call-devices-people-left.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { RUN, adminConversation, signIn } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1777-shots';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
let browserRef: Browser;
let pageA: Page;
let pageB: Page;
const contexts: BrowserContext[] = [];
const consoleErrors: string[] = [];

async function openAs(browser: Browser, user: TestUser, path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  contexts.push(context);
  // Every track the page opens or copies, so the test can see which device is live and that Leave ends all of them.
  await context.addInitScript(() => {
    const all: MediaStreamTrack[] = [];
    (window as unknown as { __p1777Tracks: MediaStreamTrack[] }).__p1777Tracks = all;
    const md = navigator.mediaDevices;
    const gum = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => { const s = await gum(c); all.push(...s.getTracks()); return s; };
    const clone = MediaStreamTrack.prototype.clone;
    MediaStreamTrack.prototype.clone = function patched(this: MediaStreamTrack) { const t = clone.call(this); all.push(t); return t; };
  });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

const screen = (p: Page) => p.getByTestId('call-screen');

/** The live tracks the page holds: kind and device id. */
const liveTracks = (p: Page) => p.evaluate(() => (window as unknown as { __p1777Tracks: MediaStreamTrack[] }).__p1777Tracks
  .filter((t) => t.readyState === 'live').map((t) => ({ kind: t.kind, device: t.getSettings().deviceId ?? '' })));

/** Joins the chat's group call from the chat header and waits until both tiles are there. */
async function joinCall(p: Page) {
  await p.getByTestId('chat-call-control').click();
  await expect(screen(p)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
}

/** The loudest level heard on this page's remote audio over `ms`, from the call's own audio elements. */
function heardLevel(p: Page, ms: number): Promise<number> {
  return p.evaluate(async (wait) => {
    const els = [...document.querySelectorAll('audio')].filter((a) => a.srcObject instanceof MediaStream);
    if (!els.length) return 0;
    const ctx = new AudioContext();
    await ctx.resume();
    const analysers = els.map((el) => {
      const an = ctx.createAnalyser();
      ctx.createMediaStreamSource(el.srcObject as MediaStream).connect(an);
      return an;
    });
    let peak = 0;
    const end = performance.now() + wait;
    const data = new Uint8Array(2048);
    while (performance.now() < end) {
      for (const an of analysers) {
        an.getByteTimeDomainData(data);
        for (const b of data) peak = Math.max(peak, Math.abs(b - 128));
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    await ctx.close();
    return peak;
  }, ms);
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1777: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  A = await createTestUser({ name: `DevicesA ${RUN}` });
  B = await createTestUser({ name: `DevicesB ${RUN}` });
  org = await createTestOrganization({ name: `Devices org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  // The organization's group chat is created on a member's first chat-list read.
  const sa = await signIn(A);
  const { error: e1 } = await sa.client.rpc('get_my_chats');
  if (e1) throw new Error(`get_my_chats: ${e1.message}`);
  conv = await adminConversation('group', { org_id: org.id });
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  }
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id).catch(() => undefined);
});

test('smoke: page loads and has no console errors', async () => {
  pageA = await openAs(browserRef, A, `/chats/c/${conv}`);
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  expect(consoleErrors.filter((e) => !/fetch failed|favicon/i.test(e))).toEqual([]);
});

test('both join; the people list shows both, finds by name, and a profile opens in this window while the call goes on', async () => {
  await joinCall(pageA);
  pageB = await openAs(browserRef, B, `/chats/c/${conv}`);
  await joinCall(pageB);
  await expect(pageA.getByTestId('call-people')).toContainText('2', { timeout: 30_000 });
  await pageA.getByTestId('call-people').click();
  const rows = pageA.getByTestId('call-people-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('You');
  await pageA.getByTestId('call-people-search').fill('DevicesB');
  await expect(rows).toHaveCount(1);
  const link = rows.first().locator('a');
  await expect(link).not.toHaveAttribute('target');
  await expect(link).toHaveAttribute('href', /^\/p\//);
  await pageA.screenshot({ path: `${SHOTS}/people-1280.png` });
  // P1937 (founder decision): the profile opens in this window; the call goes on under the call bar, which returns to it.
  await link.click();
  await expect(pageA).toHaveURL(/\/p\//);
  await expect(pageA.getByRole('heading', { name: /DevicesB/ }).first()).toBeVisible({ timeout: 15_000 });
  await expect(pageA.getByTestId('call-bar-return')).toBeVisible({ timeout: 10_000 });
  // B still has A in the call while A reads the profile.
  await pageB.getByTestId('call-people').click();
  await expect(pageB.getByTestId('call-people-row').filter({ hasText: 'DevicesA' })).toBeVisible({ timeout: 10_000 });
  await pageB.getByTestId('call-people-close').click();
  await pageA.getByTestId('call-bar-return').click();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'group', { timeout: 10_000 });
  await expect(pageA.getByTestId('call-people-panel')).toHaveCount(0); // the name closed the list (P1937)
  expect(consoleErrors).toEqual([]);
});

test('A switches microphone: B still hears A within 3 seconds; muted stays muted; a camera chosen while off stays off', async () => {
  await pageA.getByTestId('device-menu-mic').click();
  const mics = pageA.getByTestId('device-option-mic');
  await expect.poll(() => mics.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  await expect(pageA.getByTestId('device-menu-level')).toBeVisible();
  await pageA.screenshot({ path: `${SHOTS}/mic-menu-1280.png` });
  const unchecked = pageA.locator('[data-testid="device-option-mic"][aria-checked="false"]').first();
  const target = await unchecked.getAttribute('data-device-id');
  await unchecked.click();
  await expect(pageA.locator(`[data-testid="device-option-mic"][data-device-id="${target}"]`)).toHaveAttribute('aria-checked', 'true', { timeout: 5_000 });
  await expect(pageA.getByTestId('device-menu-failed')).toHaveCount(0);
  // The whole tab moved: every live microphone track (the call's, the transcript's, the meter's) is on the new device,
  // so what B hears next can only come from it.
  await expect.poll(async () => (await liveTracks(pageA)).filter((t) => t.kind === 'audio').map((t) => t.device), { timeout: 5_000 })
    .toEqual(expect.arrayContaining([target]));
  expect((await liveTracks(pageA)).filter((t) => t.kind === 'audio' && t.device !== target), 'no track left on the old microphone').toEqual([]);
  expect(await heardLevel(pageB, 3_000), 'B hears A on the new microphone').toBeGreaterThan(2);
  await pageA.keyboard.press('Escape');

  // Muted, then switch back: still muted.
  await pageA.getByTestId('chat-call-mute').click();
  await expect(pageA.getByTestId('chat-call-mute')).toHaveAttribute('aria-label', /unmute/i);
  await pageA.getByTestId('device-menu-mic').click();
  await pageA.locator('[data-testid="device-option-mic"][aria-checked="false"]').first().click();
  await expect(pageA.getByTestId('device-menu-failed')).toHaveCount(0);
  await pageA.keyboard.press('Escape');
  await expect(pageA.getByTestId('chat-call-mute')).toHaveAttribute('aria-label', /unmute/i);
  await pageA.getByTestId('chat-call-mute').click();

  // Camera off: choosing one only remembers it.
  await expect(pageA.getByTestId('chat-call-camera')).toHaveAttribute('aria-label', /turn camera on/i);
  await pageA.getByTestId('device-menu-cam').click();
  await pageA.getByTestId('device-option-cam').first().click();
  await pageA.keyboard.press('Escape');
  await expect(pageA.getByTestId('chat-call-camera')).toHaveAttribute('aria-label', /turn camera on/i);
});

test('A presses Leave: "You left the call" with Rejoin, nothing held; Rejoin returns to the same call', async () => {
  await pageA.getByTestId('chat-call-leave').click();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
  await expect(pageA.getByTestId('call-screen-message')).toHaveText('You left the call');
  await expect(pageA.getByTestId('call-rejoin')).toBeVisible();
  // No microphone or camera is held: every track the page opened or copied has ended.
  await expect.poll(() => liveTracks(pageA), { timeout: 10_000 }).toEqual([]);
  await pageA.screenshot({ path: `${SHOTS}/left-1280.png` });
  await expect(pageB.getByTestId('call-people')).toContainText('1', { timeout: 30_000 });
  await pageA.getByTestId('call-rejoin').click();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
  await expect(pageB.getByTestId('call-people')).toContainText('2', { timeout: 30_000 });
});

/** Every visible button and link inside `scope` is at least 40px high and inside the viewport. */
async function fits(p: Page, scope: string): Promise<string[]> {
  return p.evaluate((sel) => {
    const bad: string[] = [];
    for (const root of document.querySelectorAll(sel)) {
      for (const el of root.querySelectorAll<HTMLElement>('button, a[href], input')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue; // hidden at this width
        const name = el.getAttribute('aria-label') || el.getAttribute('data-testid') || el.textContent?.trim() || el.tagName;
        if (r.height < 40) bad.push(`${name}: ${Math.round(r.height)}px high`);
        if (r.left < -1 || r.right > window.innerWidth + 1) bad.push(`${name}: outside the width`);
      }
    }
    return bad;
  }, scope);
}

test('at 375x667, 320x640, 768x1024 and 1280x800: menus, list and leave screen fit, controls are 40px, menus work by keyboard', async () => {
  test.setTimeout(300_000);
  for (const [w, h] of [[375, 667], [320, 640], [768, 1024], [1280, 800]] as const) {
    await pageA.setViewportSize({ width: w, height: h });
    await expect.poll(() => pageA.evaluate(() => window.innerWidth)).toBe(w);
    const where = `${w}x${h}`;
    // Polled: the bar takes the new width's layout a moment after the window has it.
    await expect.poll(() => fits(pageA, '[data-testid="call-controls-bar"]'), { message: `${where} controls`, timeout: 3_000 }).toEqual([]);

    // The devices, opened and used by keyboard: the microphone's arrow on a desktop, More on a phone (P1857, D17).
    const phone = w < 1024;
    const box = phone ? 'device-menu-body' : 'device-menu';
    if (phone) {
      await pageA.getByTestId('call-more').focus();
      await pageA.keyboard.press('Enter');
      expect(await fits(pageA, '[data-testid="call-more-menu"]'), `${where} More`).toEqual([]);
      await pageA.getByTestId('more-devices').focus();
    } else {
      await pageA.getByTestId('device-menu-mic').focus();
    }
    await pageA.keyboard.press('Enter');
    await expect(pageA.getByTestId(box)).toBeVisible();
    if (!phone) await expect(pageA.getByTestId(box)).toBeFocused();
    await expect.poll(() => pageA.getByTestId('device-option-mic').count()).toBeGreaterThanOrEqual(2);
    expect(await fits(pageA, `[data-testid="${box}"]`), `${where} menu`).toEqual([]);
    // Polled: the menu grows as the lists arrive and is placed again on the next frame. A phone's sheet may scroll.
    await expect.poll(async () => {
      const b = await pageA.getByTestId(box).boundingBox();
      return !!b && b.x >= 0 && b.x + b.width <= w + 1 && b.y >= 0 && (phone || b.y + b.height <= h + 1);
    }, { message: `${where} menu inside the window`, timeout: 3_000 }).toBe(true);
    await pageA.screenshot({ path: `${SHOTS}/menu-${where}.png` });
    // Tab reaches an option; Escape closes and keeps the call on screen.
    for (let i = 0; i < 4 && !(await pageA.locator(`[data-testid="${box}"] :focus`).count()); i += 1) await pageA.keyboard.press('Tab');
    await expect(pageA.locator(`[data-testid="${box}"] :focus`)).toHaveCount(1);
    if (phone) {
      // P1857 (D17): the sheet itself stays on the screen, and its last device can be reached and seen.
      const sheet = (await pageA.getByTestId('call-sheet-devices').boundingBox())!;
      expect(sheet.y + sheet.height, `${where} sheet`).toBeLessThanOrEqual(h + 1);
      const last = pageA.getByTestId(box).getByRole('radio').last();
      for (let i = 0; i < 40 && !(await last.evaluate((el) => el === document.activeElement)); i += 1) await pageA.keyboard.press('Tab');
      await expect(last).toBeFocused();
      const l = (await last.boundingBox())!;
      expect(l.y >= 0 && l.y + l.height <= h + 1, `${where} last device in view`).toBe(true);
    }
    // Enter picks one that was not picked.
    const id = await pageA.getByTestId(box).locator('[role="radio"][aria-checked="false"]').last().getAttribute('data-device-id');
    const other = pageA.getByTestId(box).locator(`[role="radio"][data-device-id="${id}"]`).last();
    await other.focus();
    await pageA.keyboard.press('Enter');
    await expect(other, `${where} Enter picks it`).toHaveAttribute('aria-checked', 'true');
    await pageA.keyboard.press('Escape');
    await expect(pageA.getByTestId(box)).toHaveCount(0);
    await expect(screen(pageA)).toHaveAttribute('data-mode', 'group');

    // The people list.
    await pageA.getByTestId('call-people').click();
    await expect(pageA.getByTestId('call-people-panel')).toBeVisible();
    expect(await fits(pageA, '[data-testid="call-people-panel"]'), `${where} people`).toEqual([]);
    await pageA.screenshot({ path: `${SHOTS}/people-${where}.png` });
    await pageA.getByTestId('call-people-close').click();

    // The screen after Leave, then back in.
    await pageA.getByTestId('chat-call-leave').click();
    await expect(screen(pageA)).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
    expect(await fits(pageA, '[data-testid="call-after-leave"]'), `${where} after leave`).toEqual([]);
    await pageA.screenshot({ path: `${SHOTS}/left-${where}.png` });
    await pageA.getByTestId('call-rejoin').click();
    await expect(screen(pageA)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
  }
});
