/**
 * @file p1963-system-hang-up.spec.ts
 * @description P1963: Android (or a headset) ends a one-to-one call from outside the page. Only that person leaves: the
 * other one stays in the call, and Call in the chat brings the first one back into the same call. Two simulated people in
 * real Chromium against the real call engine on TEST (setup as e2e/p1956-reproduce.spec.ts); A runs inside a stand-in for
 * the store app, which sends the page the same `callEndedBySystem` event the phone does.
 *
 * Cost: two users, one call of about a minute.
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1963-system-hang-up.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { signIn, RUN } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const TIMER = /^\d{1,2}:\d{2}/;

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
const contexts: BrowserContext[] = [];
/** Every chat_call_respond action sent, by whom. */
const actions: string[] = [];

/** The store app's plugin as the page sees it: it keeps the page's listeners, so the test can send the phone's event. */
const STORE_APP = () => {
  const heard = new Map<string, Set<(d: unknown) => void>>();
  const StoreShell = {
    getInfo: async () => ({ shell: 'capacitor', version: '1.7', receiveCalls: true, notificationsEnabled: true, fullScreenAllowed: true }),
    setReceiveCalls: async () => ({ receiveCalls: true, notificationsEnabled: true, fullScreenAllowed: true }),
    setAccount: async () => ({}),
    openCallSetting: async () => {},
    callState: async () => {},
    confirmAnswer: async () => ({ ok: false }),
    addListener: async (event: string, fn: (d: unknown) => void) => {
      const set = heard.get(event) ?? new Set();
      heard.set(event, set.add(fn));
      return { remove: () => { set.delete(fn); } };
    },
  };
  Object.assign(window, {
    Capacitor: { isNativePlatform: () => true, Plugins: { StoreShell } },
    /** Answers how many listeners heard it, so an event nobody listens for fails the test instead of passing it. */
    phoneSends: (event: string) => { const fns = [...(heard.get(event) ?? [])]; fns.forEach((fn) => fn({})); return fns.length; },
  });
};

async function openAs(browser: Browser, user: TestUser, who: string, path: string, inApp: boolean): Promise<Page> {
  const context = await browser.newContext();
  contexts.push(context);
  if (inApp) await context.addInitScript(STORE_APP);
  context.on('request', (q) => {
    if (!q.url().includes('chat_call_respond')) return;
    actions.push(`${who} ${/"p_action"\s*:\s*"([a-z_]+)"/.exec(q.postData() ?? '')?.[1] ?? 'unreadable'}`);
  });
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}
const hangUps = () => actions.filter((a) => !/ (accept|ringing)$/.test(a));
const screen = (p: Page) => p.getByTestId('call-screen');
const statusOf = (p: Page) => p.getByTestId('call-screen-status');
async function inCall(p: Page, who: string) {
  await expect(screen(p), who).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
  await expect(statusOf(p), who).toHaveText(TIMER, { timeout: 60_000 });
}
async function callRows() {
  const { data, error } = await supabaseAdmin.from('chat_calls').select('id, ended_at, end_reason').eq('conversation_id', conv);
  if (error) throw new Error(`chat_calls: ${error.message}`);
  return data ?? [];
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1963-system-hang-up: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `SystemEndA ${RUN}` });
  B = await createTestUser({ name: `SystemEndB ${RUN}` });
  org = await createTestOrganization({ name: `System end org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  const sa = await signIn(A);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  conv = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  if (!conv) throw new Error('could not resolve conversation id');
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' })
      .eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  }
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  if (conv) await supabaseAdmin.from('chat_conversations').delete().eq('id', conv);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id).catch(() => undefined);
});

test('the phone ends the call for A only: B stays, and Call brings A back into the same call', async ({ browser }) => {
  const pageA = await openAs(browser, A, 'A', `/chats/c/${conv}`, true);
  const pageB = await openAs(browser, B, 'B', '/chats', false);
  const call = pageA.getByTestId('chat-call-video');
  await expect(call).toBeVisible({ timeout: 45_000 });
  await expect(pageB.getByTestId('chat-list')).toBeVisible({ timeout: 45_000 });
  await call.click();
  await pageB.getByTestId('incoming-accept').click({ timeout: 45_000 });
  await inCall(pageA, 'A after the answer');
  await inCall(pageB, 'B after the answer');

  const heard = await pageA.evaluate(() => (window as unknown as { phoneSends: (e: string) => number }).phoneSends('callEndedBySystem'));
  expect(heard, 'the page listens for the phone\'s event').toBe(1);
  await expect(screen(pageA), 'A is out of the call').toHaveCount(0, { timeout: 15_000 });
  // A hang-up ends the call on the server at once and B hears of it within seconds; past 15 s none came.
  await pageB.waitForTimeout(15_000);
  await expect(screen(pageB), 'B is still in the call').toHaveAttribute('data-mode', /^(direct|connecting)$/);
  expect(hangUps(), 'no hang-up was sent').toEqual([]);
  const [first, ...more] = await callRows();
  expect(more).toEqual([]);
  expect(first.ended_at, 'the call runs on the server').toBeNull();

  await call.click();
  await inCall(pageA, 'A after Call');
  await inCall(pageB, 'B once A is back');
  expect((await callRows()).map((r) => r.id), 'the same call, no second one').toEqual([first.id]);
  await expect(pageB.getByTestId('incoming-call'), 'B was not rung again').toHaveCount(0);

  // Control: the listener above sees a real hang-up, and the red button still ends the call for both (P1920).
  await pageA.getByTestId('chat-call-leave').click();
  await expect.poll(hangUps, { timeout: 30_000 }).toEqual(['A hang_up']);
  await expect(screen(pageB), 'B after A pressed End call').toHaveCount(0, { timeout: 30_000 });
  expect((await callRows())[0].end_reason).toBe('hung_up');
});
