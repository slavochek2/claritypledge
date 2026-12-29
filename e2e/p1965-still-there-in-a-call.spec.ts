/**
 * @file p1965-still-there-in-a-call.spec.ts
 * @description P1965 in a real meeting call on TEST, with one person in it: the question stands in the page and in the real
 * floating window at once, Stay in the window closes both and reaches the server, and a press on the notification picks the tab
 * that holds the call. The 20 minutes are not waited for: the page's clock is moved on (Date.now only; the call engine and the
 * server keep real time). Real waiting in a hidden tab, and what is heard, are measured outside this test.
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1965-still-there-in-a-call.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, purgeChatFor, signIn } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const TITLE = 'Are you still there?';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  // Notifications need the full browser (the small headless one refuses them), drawing them itself: macOS drops a test browser's.
  channel: 'chromium',
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
      '--use-mock-keychain', '--disable-features=NativeNotifications,SystemNotifications',
    ],
  },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

let host: TestUser;
let conv = '';
let context: BrowserContext;
let page: Page;
const consoleErrors: string[] = [];

/** Moves the page's clock on and lets the question look at it, as a page does that comes back into view. */
const later = (seconds: number) => page.evaluate((s) => {
  (window as unknown as { ahead: number }).ahead += s * 1000;
  document.dispatchEvent(new Event('visibilitychange'));
}, seconds);
/** The floating window, as a page of its own for real presses in it. */
const small = () => context.pages().find((p) => p !== page && p.url() === 'about:blank');
const ackAt = async () => {
  const { data, error } = await supabaseAdmin.from('chat_call_watch').select('alone_ack_at, chat_calls!inner(conversation_id, ended_at)').eq('chat_calls.conversation_id', conv).is('chat_calls.ended_at', null).maybeSingle();
  if (error) throw new Error(`watch: ${error.message}`);
  return data?.alone_ack_at ? Date.parse(data.alone_ack_at) : 0;
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000); // the sign-in loads the whole app once
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1965: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  host = await createTestUser({ name: `Alone ${RUN}` });
  const s = await signIn(host);
  conv = (await ok<{ conversation_id: string }>(s.client.rpc('circle_create', {}), 'circle_create')).conversation_id;
  const on = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (on.error) throw new Error(`switch on: ${on.error.message}`);
  const allow = await supabaseAdmin.from('chat_call_allow').insert({ user_id: host.user.id });
  if (allow.error) throw new Error(`allow: ${allow.error.message}`);
  context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera', 'notifications'] });
  page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  await page.addInitScript(() => {
    const w = window as unknown as { ahead: number };
    w.ahead = 0;
    const real = Date.now.bind(Date);
    Date.now = () => real() + w.ahead;
  });
  await setTestSession(page, host.email);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  await context?.close().catch(() => undefined);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor([], [conv]);
  }
  if (!host) return;
  await supabaseAdmin.from('chat_call_allow').delete().eq('user_id', host.user.id);
  await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').eq('created_by', host.user.id);
  await purgeChatFor([host.user.id]);
  await deleteTestUser(host.user.id).catch(() => undefined);
});

test('smoke: page loads and has no console errors; alone in the call, the floating window waits for others', async () => {
  await page.goto(`/chats/c/${conv}`);
  await page.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
  await page.getByTestId('call-more').click({ timeout: 15_000 });
  await page.getByTestId('call-pop-out').click();
  await expect.poll(() => small() !== undefined, { timeout: 10_000 }).toBe(true);
  await expect(small()!.getByTestId('floating-call-window')).toContainText('Waiting for others to join');
  expect(consoleErrors.filter((e) => !/fetch failed|favicon/i.test(e))).toEqual([]);
});

test('at 20 minutes the page and the floating window ask; Stay in the window closes both and reaches the server', async () => {
  await later(20 * 60 + 10);
  await expect(page.getByTestId('alone-check')).toContainText(TITLE);
  const win = small()!;
  await expect(win.getByTestId('floating-alone-question')).toContainText(TITLE);
  await expect(win.getByTestId('floating-alone-time')).toHaveText(/^1:[3-5]\d$/);
  for (const [width, height] of [[320, 240], [240, 160]]) {
    await win.setViewportSize({ width, height });
    await expect(win.getByTestId('floating-alone-stay')).toBeInViewport({ ratio: 1 });
    await expect(win.getByTestId('floating-call-end')).toBeInViewport({ ratio: 1 });
  }
  // The dialog on the page keeps the page from taking presses; the window's own buttons must still take them.
  for (const id of ['floating-call-mute', 'floating-call-end']) await win.getByTestId(id).click({ trial: true, timeout: 5_000 });
  const before = await ackAt();
  await win.getByTestId('floating-alone-stay').click({ timeout: 5_000 });
  await expect(page.getByTestId('alone-check')).toHaveCount(0);
  await expect(win.getByTestId('floating-alone-question')).toHaveCount(0);
  await expect(page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group');
  await expect.poll(ackAt, { timeout: 10_000 }).toBeGreaterThan(before);
});

test('the next question, away from the call: a notification, and a press on it picks the tab with the call', async () => {
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/call-notify-sw.js'); // the site's own worker is not built for the dev server
    await navigator.serviceWorker.ready;
    document.hasFocus = () => false; // Playwright's pages always say they are in use
    // What the page asked for, apart from what the browser lists, so a failure names its side.
    const asked: string[] = ((window as unknown as { asked: string[] }).asked = []);
    const show = ServiceWorkerRegistration.prototype.showNotification;
    ServiceWorkerRegistration.prototype.showNotification = function (title, options) {
      return show.call(this, title, options).then(() => { asked.push('shown'); }, (e: unknown) => { asked.push(`refused: ${String(e)}`); throw e; });
    };
  });
  await small()!.evaluate(() => { document.hasFocus = () => false; });
  const other = await context.newPage();
  await setTestSession(other, host.email);
  await other.goto(`/chats/c/${conv}`); // the same address: only the tab itself can say which one holds the call
  await later(20 * 60 + 10);
  await expect(page.getByTestId('alone-check')).toContainText(TITLE);
  const tags = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.tag));
  await expect.poll(() => page.evaluate(() => (window as unknown as { asked: string[] }).asked)).toEqual(['shown']);
  await expect.poll(tags).toEqual([`still-there-${conv}`]);

  const worker = context.serviceWorkers().find((w) => w.url().endsWith('/call-notify-sw.js'))!;
  // A press made by a script may not focus a tab, so the choice is recorded instead and compared with the tab that has the call.
  const pressed = await worker.evaluate(async () => {
    const scope = globalThis as unknown as ServiceWorkerGlobalScope;
    const chosen: string[] = [];
    WindowClient.prototype.focus = async function focus(this: WindowClient) { chosen.push(this.id); return this; };
    const [notification] = await scope.registration.getNotifications();
    const event = new NotificationEvent('notificationclick', { notification: notification! });
    let work: Promise<unknown> = Promise.resolve();
    Object.defineProperty(event, 'waitUntil', { value: (p: Promise<unknown>) => { work = p; } });
    scope.dispatchEvent(event);
    await work;
    const tabs = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const holding: string[] = [];
    for (const tab of tabs) {
      const { port1, port2 } = new MessageChannel();
      const yes = new Promise<boolean>((r) => { port1.onmessage = () => r(true); setTimeout(() => r(false), 1000); });
      tab.postMessage({ type: 'cp-holds-call', conversationId: (notification!.data as { conversationId: string }).conversationId }, [port2]);
      if (await yes) holding.push(tab.id);
    }
    return { chosen, holding, tabs: tabs.length };
  });
  expect(pressed.tabs).toBeGreaterThanOrEqual(2);
  expect(pressed.holding).toHaveLength(1);
  expect(pressed.chosen).toEqual(pressed.holding);
  await expect(page.getByTestId('alone-check')).toContainText(TITLE); // a press is not a Stay

  await page.getByTestId('alone-check-stay').click();
  await expect(page.getByTestId('alone-check')).toHaveCount(0);
  await expect.poll(tags).toEqual([]);
  await other.close();
  await expect(page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group');
});
