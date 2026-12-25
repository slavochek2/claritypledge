/**
 * @file p1892-meeting-hours.spec.ts
 * @description P1892 in real browsers on TEST, a Free host and two guests. In an event a guest opened first, the host is
 * told on every join that the hours can run out during this call, the guest never; with the hours used up nobody is
 * thrown out and people can come back; afterwards the host is refused with the reason, and the guest reads that it is the
 * host's. In a meeting chat a full call says so to the person admitted and to the host. The Usage page shows the seeded
 * numbers and exemptions. Screenshots: test-results/p1892 (git-ignored).
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1892-meeting-hours.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';

const SHOTS = 'test-results/p1892';
const WIDTHS = [[1280, 800], [375, 700], [320, 640], [360, 643]] as const;

test.use({
  trace: 'off', video: 'off', screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let H: TestUser;
let A: TestUser;
let B: TestUser;
let conv = '';
let pageH: Page;
let pageA: Page;
let eventId = '';
let slug = '';
let eventConv = '';
let code = '';
const contexts: BrowserContext[] = [];

const must = async (what: string, q: PromiseLike<{ error: { message: string } | null }>) => {
  const { error } = await q;
  if (error) throw new Error(`${what}: ${error.message}`);
};
const month = () => `${new Date().toISOString().slice(0, 7)}-01`;
const setMinutes = (u: TestUser, minutes: number) => must('hours', supabaseAdmin.from('plan_usage')
  .upsert({ user_id: u.user.id, month: month(), meeting_seconds: minutes * 60 }, { onConflict: 'user_id,month' }));
const endCalls = (chat: string) => must('end calls', supabaseAdmin.from('chat_calls')
  .update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', chat).is('ended_at', null));

async function open(browser: Browser, user: TestUser, path = `/chats/c/${conv}`): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  // What the server answered to each press on Join, for a failed run.
  page.on('response', (r) => { if (r.url().includes('/functions/v1/call-pass')) console.log(`P1892 call-pass ${user.user.id === H.user.id ? 'host' : 'guest'}: ${r.status()}`); });
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}
/** The 1st of the next UTC month, worked out here and not with the app's own code. */
const renewal = () => {
  const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${names[(new Date().getUTCMonth() + 1) % 12]} 1`;
};
const join = (page: Page) => page.getByTestId('chat-call-control').click({ timeout: 45_000 });
const joinEvent = (page: Page) => page.getByTestId('meeting-join').click({ timeout: 45_000 });
const inCall = (page: Page) => expect(page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });

async function shoot(page: Page, name: string) {
  for (const [w, h] of WIDTHS) {
    await page.setViewportSize({ width: w, height: h });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(w);
    await page.waitForTimeout(300);
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name}: no sideways scroll at ${w}`).toBe(true);
    await page.screenshot({ path: `${SHOTS}/${name}-${w}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error('p1892: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  const { data, error } = await supabaseAdmin.from('plan_settings').select('enforce').limit(1).single();
  if (error) throw new Error(`plan_settings: ${error.message}`);
  if (!data?.enforce) throw new Error('p1892: plan_settings.enforce is false on TEST; this test needs it on and never changes it');
  H = await createTestUser({ name: `Hostly ${RUN}` });
  A = await createTestUser({ name: `Annie ${RUN}` });
  B = await createTestUser({ name: `Bobby ${RUN}` });
  const sH = await signIn(H);
  ({ conversation_id: conv, code } = await ok<{ conversation_id: string; code: string }>(sH.client.rpc('circle_create', {}), 'circle_create'));
  slug = `p1892-hours-${RUN}-${Math.random().toString(36).slice(2, 7)}`;
  const { data: ev, error: evError } = await supabaseAdmin.from('events').insert({
    slug, title: `P1892 hours ${RUN}`, description: 'P1892 meeting hours E2E', datetime: new Date().toISOString(), duration_minutes: 90,
    location: 'Online on Clarity Pledge', meeting_mode: 'online_cp', host_id: H.user.id, preparation_enabled: false,
  }).select('id').single();
  if (evError || !ev) throw new Error(`event: ${evError?.message}`);
  eventId = ev.id;
  await must('rsvps', supabaseAdmin.from('event_rsvps').insert([H, A].map((u) => ({ event_id: eventId, profile_id: u.user.id }))));
  // The event's chat is created on a member's chat-list read.
  const chats = await ok<{ conversation_id: string; event_id: string | null }[]>(sH.client.rpc('get_my_chats'), 'get_my_chats');
  eventConv = chats.find((c) => c.event_id === eventId)?.conversation_id ?? '';
  expect(eventConv, 'the event has a chat').not.toBe('');
  await must('switch on', supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).in('id', [conv, eventConv]));
  await must('allow', supabaseAdmin.from('chat_call_allow').insert([H, A, B].map((u) => ({ user_id: u.user.id }))));
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [H, A, B].filter(Boolean).map((u) => u.user.id);
  for (const chat of [conv, eventConv].filter(Boolean)) {
    await endCalls(chat);
    await must('delete calls', supabaseAdmin.from('chat_calls').delete().eq('conversation_id', chat));
  }
  if (conv) await purgeChatFor([], [conv]);
  if (ids.length) {
    await must('allow', supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
    if (eventId) await must('event', supabaseAdmin.from('events').delete().eq('id', eventId));
    await purgeChatFor(ids);
    await deleteTestUsers(ids); // plan_usage and both exemption rows go with the person
  }
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [who, p] of [['host', pageH], ['guest', pageA]] as const) await p?.screenshot({ path: `${SHOTS}/failed-${who}.png` }).catch(() => undefined);
});

test('in an event a guest opened first, the host is told on every join, the guest never', async ({ browser }) => {
  await setMinutes(H, 270);
  pageA = await open(browser, A, `/events/${slug}/room`);
  await joinEvent(pageA);
  await inCall(pageA);
  pageH = await open(browser, H, `/events/${slug}/room`);
  await joinEvent(pageH);
  await inCall(pageH);
  const notice = pageH.getByTestId('call-hours-notice');
  await expect(notice).toContainText(/^About (30|29|28|27) minutes left this month\. You can finish this call even if it runs longer\./, { timeout: 30_000 });
  await expect(notice.getByRole('link', { name: 'See usage' })).toHaveAttribute('href', '/settings/usage');
  await notice.hover(); // stays while the pointer rests on it
  for (const [w, h] of WIDTHS) {
    await pageH.setViewportSize({ width: w, height: h });
    await notice.hover();
    // Whole, and nothing of the call's own bar is under it.
    await expect(notice.getByRole('link', { name: 'See usage' }), `the link at ${w}x${h}`).toBeInViewport({ ratio: 1 });
    await pageH.getByTestId('chat-call-leave').click({ trial: true, timeout: 5_000 });
    await notice.hover();
    await pageH.screenshot({ path: `${SHOTS}/host-hours-low-${w}.png` });
  }
  await pageH.setViewportSize({ width: 1280, height: 800 });
  await expect(pageA.getByTestId('call-hours-notice')).toHaveCount(0);

  await pageH.reload();
  await joinEvent(pageH);
  await inCall(pageH);
  await expect(notice, 'every join says it').toContainText(/^About \d+ minutes left this month\./, { timeout: 30_000 });
  await expect(pageA.getByTestId('call-hours-notice')).toHaveCount(0);
});

test('with the hours used up during the call the count goes on, nobody is thrown out and people can still join', async () => {
  await setMinutes(H, 300);
  // Until the sweep has counted past the limit with both in the call.
  await expect.poll(async () => {
    const { data } = await supabaseAdmin.from('plan_usage').select('meeting_seconds').eq('user_id', H.user.id).eq('month', month()).single();
    return data?.meeting_seconds ?? 0;
  }, { timeout: 180_000, intervals: [5_000] }).toBeGreaterThan(300 * 60);
  await pageH.waitForTimeout(65_000); // and one more turn of the sweep, which used to remove people
  await inCall(pageH);
  await inCall(pageA);
  for (const p of [pageA, pageH]) {
    await p.reload();
    await joinEvent(p);
    await inCall(p);
  }
});

test('once that call is over: the host reads their own limit and when it renews, the guest that the host is out of hours', async () => {
  for (const p of [pageH, pageA]) await p.getByTestId('chat-call-leave').click();
  await endCalls(eventConv);
  // The last call keeps its place until its own deadline (spec Solution 3); move that deadline into the past.
  await must('deadline', supabaseAdmin.from('chat_calls').update({ ends_at: new Date(Date.now() - 1_000).toISOString() }).eq('conversation_id', eventConv));
  await setMinutes(H, 300);

  await pageH.goto(`/events/${slug}/room`);
  await joinEvent(pageH);
  await expect(pageH.getByTestId('meeting-hours-own')).toHaveText(`You've used this month's 5 hours of meetings. They renew on ${renewal()}.`, { timeout: 30_000 });
  await expect(pageH.getByTestId('meeting-hours-upgrade')).toHaveAttribute('href', '/pricing?period=yearly');
  await expect(pageH.getByTestId('meeting-join')).toBeEnabled();
  await shoot(pageH, 'host-refused-event');

  await pageA.goto(`/events/${slug}/room`);
  await joinEvent(pageA);
  const refused = pageA.getByTestId('call-screen').getByTestId('call-screen-message');
  await expect(refused).toHaveText("The host has used this month's meeting hours.", { timeout: 30_000 });
  await expect(pageA.getByTestId('meeting-hours-own')).toHaveCount(0);
  await expect(pageA.getByRole('link', { name: /upgrade/i })).toHaveCount(0);
  await shoot(pageA, 'guest-refused-event');

  // The same host in their own meeting chat, on the call screen.
  await pageH.goto(`/chats/c/${conv}`);
  await join(pageH);
  await expect(pageH.getByTestId('meeting-hours-own')).toContainText("You've used this month's 5 hours of meetings.", { timeout: 30_000 });
  await shoot(pageH, 'host-refused-call');
  await pageH.getByRole('link', { name: 'See usage' }).click();
  await expect(pageH).toHaveURL(/\/settings\/usage$/);
  await expect(pageH.getByTestId('call-screen')).toHaveCount(0);
});

test('admitted into a full call: the person is in the chat and reads that the call is full, the host reads it too, and a freed place works', async ({ browser }) => {
  await setMinutes(H, 0);
  await must('running call', supabaseAdmin.from('chat_calls').insert({ conversation_id: conv, started_by: H.user.id, people: 14, ends_at: new Date(Date.now() + 40 * 60_000).toISOString() }));
  const { data: call, error } = await supabaseAdmin.from('chat_calls').select('id').eq('conversation_id', conv).is('ended_at', null).single();
  if (error) throw new Error(error.message);
  // The sweep marks connections it cannot find in the engine as gone, so the stand-ins are renewed every few seconds.
  let seats = 14;
  const ids = Array.from({ length: seats }, () => crypto.randomUUID());
  // The host is not in the call here, so their page reads the count on the call's row, which the sweep keeps from the engine.
  const fill = async () => {
    const now = new Date().toISOString();
    await must('count', supabaseAdmin.from('chat_calls').update({ people: seats }).eq('id', call.id));
    await must('fill', supabaseAdmin.from('chat_call_seen').upsert(ids.slice(0, seats).map((user_id, i) => ({
      call_id: call.id, sid: `PA_p1892_${i}`, user_id, joined_at: now, last_seen: now, gone_at: null,
    })), { onConflict: 'call_id,sid' }));
  };
  await fill();
  const renew = setInterval(() => void fill().catch(() => undefined), 5_000);
  try {
    await pageH.goto(`/chats/c/${conv}`);
    const pageB = await open(browser, B, `/m/${code}`);
    await pageB.getByRole('button', { name: 'Ask to join' }).click({ timeout: 45_000 });
    // The host reads the chat and is not in the call: they let people in from the bar at its top.
    const bar = pageH.getByTestId('meeting-waiting-bar');
    await bar.getByRole('button', { name: '1 waiting · Let in' }).click({ timeout: 45_000 });
    await bar.getByRole('button', { name: 'Let in', exact: true }).click();
    await expect(bar.getByTestId('waiting-notice')).toHaveText(/ is in the chat\. The call is full\.$/, { timeout: 30_000 });
    await shoot(pageH, 'host-admitted-into-full');
    await expect(pageB).toHaveURL(new RegExp(`/chats/c/${conv}`), { timeout: 45_000 });
    await expect(pageB.getByText('This call is full. You can still write in the chat.')).toBeVisible({ timeout: 45_000 });
    await shoot(pageB, 'admitted-call-full');
    await pageB.getByRole('button', { name: 'OK', exact: true }).click();
    const box = pageB.getByTestId('composer').getByRole('textbox');
    await box.fill(`Still here ${RUN}`);
    await box.press('Enter');
    await expect(pageH.getByText(`Still here ${RUN}`).first()).toBeVisible({ timeout: 30_000 });

    seats = 13;
    await must('one leaves', supabaseAdmin.from('chat_call_seen').update({ gone_at: new Date().toISOString() }).eq('call_id', call.id).eq('sid', 'PA_p1892_13'));
    await join(pageB);
    await inCall(pageB);
  } finally {
    clearInterval(renew);
    await must('empty', supabaseAdmin.from('chat_call_seen').update({ gone_at: new Date().toISOString() }).eq('call_id', call.id).like('sid', 'PA_p1892_%'));
  }
});

test('the Usage page shows the seeded numbers, and "No monthly limit" on exactly the exempt rows', async ({ browser }) => {
  await setMinutes(A, 90);
  const page = await open(browser, A, '/settings/usage');
  const meetings = page.getByTestId('usage-meetings');
  const mirror = page.getByTestId('usage-mirror');
  await expect(page.getByTestId('usage-plan')).toHaveText('Free plan', { timeout: 30_000 });
  await expect(meetings).toContainText('1 hour 30 minutes of 5 hours used');
  await expect(mirror).toContainText('0 of 50 used');
  await expect(page.getByTestId('usage-renews')).toHaveText(`Monthly limits reset ${renewal()}`);
  await expect(page.getByTestId('usage-upgrade')).toBeVisible();
  await shoot(page, 'usage-free');

  await must('meetings exempt', supabaseAdmin.from('chat_call_share_exempt').insert({ user_id: A.user.id }));
  await page.reload();
  await expect(meetings).toContainText('No monthly limit', { timeout: 30_000 });
  await expect(meetings).toContainText('1 hour 30 minutes used');
  await expect(mirror).toContainText('0 of 50 used');
  await expect(mirror).not.toContainText('No monthly limit');
  await expect(page.getByTestId('usage-upgrade'), 'Premium still raises the Mirror limit').toBeVisible();
  await shoot(page, 'usage-meetings-exempt');

  await must('all exempt', supabaseAdmin.from('plan_exempt').insert({ user_id: A.user.id }));
  await page.reload();
  await expect(mirror).toContainText('No monthly limit', { timeout: 30_000 });
  await expect(meetings).toContainText('No monthly limit');
  await expect(page.getByTestId('usage-upgrade')).toHaveCount(0);
  await shoot(page, 'usage-exempt');
});
