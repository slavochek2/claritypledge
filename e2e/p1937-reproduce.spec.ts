/**
 * @file p1937-reproduce.spec.ts
 * @description P1937: in a real circle meeting on TEST (a host, and a member admitted through the meeting link), clicking
 * the other person's name in People opens their profile in the same window (founder decision): the call goes on for both
 * under the call bar, and Return to call brings the call screen back. Run for the member clicking the host, then for the
 * host clicking the member. A second tab of the app opened during the call ends nothing either. It spends real engine participant-minutes.
 *
 * Run: npx playwright test --project=chromium e2e/p1937-reproduce.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

let H: TestUser;
let M: TestUser;
const HOST = `Hostp${RUN}`;
const MEMBER = `Memp${RUN}`;
let conv = '';
let code = '';
let browserRef: Browser;
let pageH: Page;
let pageM: Page;
const contexts: BrowserContext[] = [];
const consoleErrors: string[] = [];
const traffic = { requests: 0, bytes: 0 };

async function openAs(user: TestUser, path: string): Promise<Page> {
  const context = await browserRef.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  // TEST answers an occasional 500 under load; its address is printed so a console error in this run can be traced.
  page.on('response', (r) => { if (r.status() >= 500) console.log(`p1937: ${r.status()} ${r.request().method()} ${r.url().slice(0, 160)}`); });
  // Cost Budget measurement: the requests and bytes this page sends to TEST's database server.
  page.on('requestfinished', (r) => { if (SUPABASE_URL && r.url().startsWith(SUPABASE_URL)) { traffic.requests += 1; void r.sizes().then((z) => { traffic.bytes += z.responseBodySize + z.responseHeadersSize; }).catch(() => undefined); } });
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

/** What a real browser does to a tab another tab covers: visibilityState hidden, and a visibilitychange event.
 *  Playwright keeps a tab visible behind a new one (measured: 'visible' even when headed). */
async function setHidden(p: Page, hidden: boolean) {
  await p.evaluate((h) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

const screen = (p: Page) => p.getByTestId('call-screen');
const inCall = (p: Page) => p.locator('[data-testid="call-screen"], [data-testid="call-bar-end"]').first();

async function openPeople(p: Page) {
  if (await p.getByTestId('call-people-panel').isVisible()) return;
  await p.getByTestId('call-people').click();
  await expect(p.getByTestId('call-people-panel')).toBeVisible({ timeout: 10_000 });
}

/** Whether either call page reloaded since `markCallPages` (a reload drops the call). */
async function markCallPages() {
  for (const p of [pageH, pageM]) await p.evaluate(() => { (window as unknown as { __p1937: number }).__p1937 = 1; });
}
async function expectNoReload() {
  for (const p of [pageH, pageM]) expect(await p.evaluate(() => (window as unknown as { __p1937?: number }).__p1937 === 1), 'call page kept (no reload)').toBe(true);
}

/** P1937 (founder decision): the name opens the profile in this window, the call screen gives way to the call bar, the
 *  call goes on for both, and the call bar's Return to call brings the call screen back with the list closed. */
async function profileFromPeopleKeepsTheCall(clicker: Page, other: Page, name: string, clickerName: string) {
  await openPeople(clicker);
  await markCallPages();
  let popup: Page | null = null;
  const onPage = (p: Page) => { popup = p; };
  clicker.context().on('page', onPage);
  await clicker.getByTestId('call-people-row').filter({ hasText: name }).locator('a').click();
  await expect(clicker).toHaveURL(/\/p\//, { timeout: 15_000 });
  await expect(clicker.getByRole('heading', { name: new RegExp(name) }).first()).toBeVisible({ timeout: 15_000 });
  await clicker.waitForTimeout(10_000);
  clicker.context().off('page', onPage);
  expect(popup, 'the profile opens in the same window, not a new tab').toBeNull();
  await expect(clicker.getByTestId('call-bar-return')).toBeVisible();
  await openPeople(other); // its rows exist only while the list is open
  await expect(other.getByTestId('call-people-row').filter({ hasText: clickerName })).toBeVisible({ timeout: 10_000 });
  await clicker.getByTestId('call-bar-return').click();
  await expect(screen(clicker)).toBeVisible({ timeout: 10_000 });
  await expect(clicker.getByTestId('call-people-panel')).toHaveCount(0);
  // Review round 1 (Gemini 1, Codex 1): back in the call over the same profile, the same name opens it again: the call
  // screen gives way to the call bar although the address does not change.
  await openPeople(clicker);
  await clicker.getByTestId('call-people-row').filter({ hasText: name }).locator('a').click();
  await expect(clicker.getByTestId('call-bar-return')).toBeVisible({ timeout: 10_000 });
  await expect(screen(clicker)).toHaveCount(0);
  await clicker.getByTestId('call-bar-return').click();
  await expect(screen(clicker)).toBeVisible({ timeout: 10_000 });
  await expectNoReload();
  expect(consoleErrors).toEqual([]);
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1937: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  H = await createTestUser({ name: `${HOST} Tester` });
  M = await createTestUser({ name: `${MEMBER} Tester` });
  const sH = await signIn(H);
  const r = await ok<{ conversation_id: string; code: string }>(sH.client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: H.user.id }, { user_id: M.user.id }]);
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  console.log(`p1937: browser traffic to TEST's database server: ${traffic.requests} requests, ${Math.round(traffic.bytes / 1024)} KB`);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [H, M].filter(Boolean).map((u) => u.user.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor([], [conv]);
  }
  if (ids.length) {
    await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
    await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
    await purgeChatFor(ids);
    await deleteTestUsers(ids).catch(() => undefined);
  }
});

test('smoke: the host starts the meeting and the member is admitted, with no console errors', async () => {
  // The dev server reloads every open page the first time a lazy route needs a dependency it has not prepared yet (no
  // such reload exists in a built app). Both profiles are opened once before the call, so that reload happens now.
  {
    const wc = await browserRef.newContext();
    contexts.push(wc);
    const warm = await wc.newPage();
    await setTestSession(warm, H.email);
    for (const u of [H, M]) {
      const { data } = await supabaseAdmin.from('profiles').select('slug').eq('id', u.user.id).single();
      await warm.goto(`/p/${(data as { slug: string }).slug}`);
      await warm.waitForLoadState('networkidle').catch(() => undefined);
    }
    await warm.goto(`/m/${code}`);
    await warm.waitForTimeout(3_000);
    await warm.close();
  }
  pageH = await openAs(H, `/chats/c/${conv}`);
  await expect(pageH.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageH.getByTestId('chat-call-control').click();
  await expect(screen(pageH)).toBeVisible({ timeout: 45_000 });
  pageM = await openAs(M, `/m/${code}`);
  await pageM.getByRole('button', { name: 'Ask to join' }).click();
  await openPeople(pageH);
  await expect(pageH.getByTestId('call-waiting-row')).toHaveCount(1, { timeout: 30_000 });
  await pageH.getByTestId('call-waiting-section').getByRole('button', { name: /Admit/ }).first().click();
  await expect(screen(pageM)).toBeVisible({ timeout: 45_000 });
  await expect(pageH.getByTestId('call-people-row').filter({ hasText: MEMBER })).toBeVisible({ timeout: 30_000 });
  expect(consoleErrors).toEqual([]);
});

test('the member opens the host\'s profile from People: it opens in the same window and both stay in the call', async () => {
  await profileFromPeopleKeepsTheCall(pageM, pageH, HOST, MEMBER);
});

test('the host opens the member\'s profile from People: it opens in the same window and both stay in the call', async () => {
  await profileFromPeopleKeepsTheCall(pageH, pageM, MEMBER, HOST);
});

test('a second tab of the app opened during the call (hidden behind it) ends nothing for either person', async () => {
  await markCallPages();
  const second = await pageM.context().newPage();
  await second.goto('/chats');
  await setHidden(pageM, true);
  await second.waitForTimeout(15_000);
  await setHidden(pageM, false);
  await second.close();
  await expect(inCall(pageM)).toBeVisible();
  await openPeople(pageH);
  await expect(pageH.getByTestId('call-people-row').filter({ hasText: MEMBER })).toBeVisible({ timeout: 10_000 });
  await expectNoReload();
  expect(consoleErrors).toEqual([]);
});
