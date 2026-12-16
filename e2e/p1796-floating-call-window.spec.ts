/**
 * @file p1796-floating-call-window.spec.ts
 * @description P1796: the floating call window in a real group call between two people on TEST, against the real call
 * engine. Pop out opens it; alone it waits for others; with the other person in it shows them, video moving; Mute in it
 * mutes the call page too; its camera button turns the camera on and off, with the self-view in its corner; Share screen in
 * it starts a share (wiring only: the fake capture flags skip the chooser) and Stop sharing ends it; closing it keeps the call and Pop out
 * reopens it; Leave from it closes it. Chromium's fake devices stand in for cameras, microphones and the screen.
 * The window opening by itself on a tab switch, and the video moving with the call tab hidden, need a real person switching
 * tabs (Playwright brought a second tab to the front and the call tab still reported visible), so both are browser checks.
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1796-floating-call-window.spec.ts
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
const SHOTS = 'test-results/p1796-shots';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
      '--auto-select-desktop-capture-source=Entire screen',
    ],
  },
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
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

const screen = (p: Page) => p.getByTestId('call-screen');

async function joinCall(p: Page) {
  await p.getByTestId('chat-call-control').click();
  await expect(screen(p)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
}

/** What the floating window shows now, read from its own document; null while it is closed. */
function floating(p: Page) {
  return p.evaluate(() => {
    const w = (window as unknown as { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
    if (!w) return null;
    const d = w.document;
    const root = d.querySelector('[data-testid="floating-call-window"]');
    const label = (id: string) => d.querySelector(`[data-testid="${id}"]`)?.getAttribute('aria-label') ?? null;
    // The other person's video, never the self-view's.
    const video = Array.from(d.querySelectorAll('video')).find((v) => !v.closest('[data-testid="floating-call-self-view"]'));
    return {
      text: root?.textContent ?? '',
      background: root ? w.getComputedStyle(root).backgroundColor : '',
      mute: label('floating-call-mute'),
      share: label('floating-call-share'),
      camera: label('floating-call-camera'),
      selfView: !!d.querySelector('[data-testid="floating-call-self-view"]'),
      buttons: Array.from(d.querySelectorAll('button')).map((b) => b.getAttribute('data-testid')),
      end: label('floating-call-end'),
      videoTime: video ? video.currentTime : null,
    };
  });
}

/** Clicks a button inside the floating window. */
function clickInWindow(p: Page, testId: string) {
  return p.evaluate((id) => {
    const w = (window as unknown as { documentPictureInPicture: { window: Window | null } }).documentPictureInPicture.window;
    (w?.document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null)?.click();
  }, testId);
}

/** The floating window as a Playwright page, for real pointer clicks inside it. */
async function pipPage(p: Page): Promise<Page> {
  const find = async () => {
    for (const x of p.context().pages()) {
      if (x === p || x.isClosed()) continue;
      if (await x.locator('[data-testid="floating-call-window"]').count().catch(() => 0)) return x;
    }
    return null;
  };
  await expect.poll(async () => (await find()) !== null, { timeout: 10_000 }).toBe(true);
  const found = await find();
  if (!found) throw new Error('p1796: the floating window is not reachable as a page');
  return found;
}

/** The window drawn at its opening size and at a small size (its controls must still fit), for the visual check. */
async function pipShot(p: Page, name: string) {
  const pip = await pipPage(p).catch(() => null);
  if (!pip) return;
  for (const [w, h] of [[320, 240], [240, 160]]) {
    await pip.setViewportSize({ width: w, height: h }).catch(() => undefined);
    await pip.screenshot({ path: `${SHOTS}/${name}-${w}x${h}.png` }).catch(() => undefined);
  }
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1796: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  A = await createTestUser({ name: `FloatA ${RUN}` });
  B = await createTestUser({ name: `FloatB ${RUN}` });
  org = await createTestOrganization({ name: `Float org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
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

test('alone: Pop out opens the window, styled as the call, saying "Waiting for others to join"', async () => {
  await joinCall(pageA);
  await pageA.getByTestId('call-more').click({ timeout: 15_000 });   // P1857, D17: Pop out is in More
  await pageA.getByTestId('call-pop-out').click();
  await expect.poll(() => floating(pageA).then((f) => f?.text ?? null), { timeout: 10_000 }).toContain('Waiting for others to join');
  const f = await floating(pageA);
  // bg-neutral-900: the page's styles reached the window.
  expect(f?.background).toBe('rgb(23, 23, 23)');
  expect(f?.end).toBe('Leave');
  // Founder 2026-12-08: the share button works both ways; the four call buttons and no ⋮ menu.
  expect(f?.share).toBe('Share screen');
  expect(f?.buttons).toEqual(['floating-call-mute', 'floating-call-camera', 'floating-call-share', 'floating-call-end']);
  expect(f?.selfView).toBe(false);
});

test('with B in the call: the window shows B, with B\'s video moving', async () => {
  pageB = await openAs(browserRef, B, `/chats/c/${conv}`);
  await joinCall(pageB);
  await pageB.getByTestId('chat-call-camera').click();
  await expect.poll(() => floating(pageA).then((f) => f?.text ?? ''), { timeout: 30_000 }).toContain(`FloatB ${RUN}`);
  await expect.poll(() => floating(pageA).then((f) => f?.videoTime ?? 0), { timeout: 30_000 }).toBeGreaterThan(0);
  const t1 = (await floating(pageA))?.videoTime ?? 0;
  await pageA.waitForTimeout(2_000);
  const t2 = (await floating(pageA))?.videoTime ?? 0;
  expect(t2).toBeGreaterThan(t1);
});

test('Mute in the window mutes the call page too', async () => {
  expect((await floating(pageA))?.mute).toBe('Mute');
  await clickInWindow(pageA, 'floating-call-mute');
  await expect(pageA.getByTestId('chat-call-mute')).toHaveAttribute('aria-label', 'Unmute', { timeout: 10_000 });
  await expect.poll(() => floating(pageA).then((f) => f?.mute)).toBe('Unmute');
  await clickInWindow(pageA, 'floating-call-mute');
  await expect(pageA.getByTestId('chat-call-mute')).toHaveAttribute('aria-label', 'Mute', { timeout: 10_000 });
});

test('the camera button in the window turns the camera on and off; the self-view shows in its corner while on', async () => {
  expect((await floating(pageA))?.camera).toBe('Turn camera on');
  await clickInWindow(pageA, 'floating-call-camera');
  await expect(pageA.getByTestId('chat-call-camera')).toHaveAttribute('aria-label', 'Turn camera off', { timeout: 20_000 });
  await expect.poll(() => floating(pageA).then((f) => f?.selfView), { timeout: 10_000 }).toBe(true);
  expect((await floating(pageA))?.camera).toBe('Turn camera off');
  await pipShot(pageA, 'self-view');
  await clickInWindow(pageA, 'floating-call-camera');
  await expect(pageA.getByTestId('chat-call-camera')).toHaveAttribute('aria-label', 'Turn camera on', { timeout: 20_000 });
  await expect.poll(() => floating(pageA).then((f) => f?.selfView), { timeout: 10_000 }).toBe(false);
});

test('Share screen pressed inside the window starts a share; Stop sharing there ends it', async () => {
  const pip = await pipPage(pageA);
  // A pointer click in the window. This proves the wiring only: with the fake capture flags above, a script's click() starts
  // a share too (control run, 2026-12-08), so whether Chrome's real chooser opens from a click in the window is a browser check.
  await pip.getByTestId('floating-call-share').click();
  await expect(pageA.getByTestId('chat-call-share')).toHaveAttribute('aria-label', 'Stop sharing', { timeout: 20_000 });
  await expect.poll(() => floating(pageA).then((f) => f?.share)).toBe('Stop sharing');
  await pip.getByTestId('floating-call-share').click();
  await expect(pageA.getByTestId('chat-call-share')).toHaveAttribute('aria-label', 'Share screen', { timeout: 20_000 });
  await expect.poll(() => floating(pageA).then((f) => (f ? f.share : 'closed'))).toBe('Share screen');
});

test('a share stopped from the call page turns the window\'s button back to Share screen', async () => {
  await pageA.getByTestId('chat-call-share').click();
  await expect.poll(() => floating(pageA).then((f) => f?.share), { timeout: 20_000 }).toBe('Stop sharing');
  await pageA.getByTestId('chat-call-share').click();
  await expect.poll(() => floating(pageA).then((f) => (f ? f.share : 'closed')), { timeout: 20_000 }).toBe('Share screen');
});

test('closing the window keeps the call; Pop out opens it again', async () => {
  await pageA.evaluate(() => (window as unknown as { documentPictureInPicture: { window: Window | null } }).documentPictureInPicture.window?.close());
  await expect.poll(() => floating(pageA)).toBeNull();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'group');
  await pageA.getByTestId('call-more').click();
  await pageA.getByTestId('call-pop-out').click();
  await expect.poll(() => floating(pageA).then((f) => f?.text ?? ''), { timeout: 10_000 }).toContain(`FloatB ${RUN}`);
});

test('Leave from the window leaves the call and closes the window', async () => {
  await clickInWindow(pageA, 'floating-call-end');
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
  await expect.poll(() => floating(pageA)).toBeNull();
  await pageA.screenshot({ path: `${SHOTS}/left-1280.png` });
});
