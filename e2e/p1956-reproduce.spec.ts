/**
 * @file p1956-reproduce.spec.ts
 * @description P1956: a one-to-one video call must keep going for 10 minutes when nobody presses anything. On production
 * two such calls ended for both at about 7 m 15 s, as `hung_up`, sent by one of the two devices. Two simulated people in
 * real Chromium against the real call engine on TEST (setup as e2e/p1711-chat-calls.spec.ts).
 *
 * Two independent records of any `hang_up`: Playwright's own request listener (sees every request leaving the page,
 * keepalive and page-close ones included), and an in-page fetch wrapper that logs the JavaScript stack that sent it,
 * which names the code path. Lifecycle breadcrumbs (visibility, pagehide, online/offline, crash) go in the same report.
 *
 * Scope: this probe covers a STEADY call (both pages shown, online, nobody touching). It does not background a tab,
 * lock a screen or close a page. A pass here means the cause needs one of those, or a phone (P1956 Root Cause, H1/H2).
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1956-reproduce.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { signIn, RUN } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const HOLD_MS = 10 * 60_000;
const CHECK_EVERY_MS = 15_000;
/** A screen that is not in the call is looked at again after this, so a brief change is not read as the end. */
const RECHECK_MS = 5_000;
const SHOTS = 'test-results/p1956-shots';
/** Modes in which the call is still on for that side (call-screen-model.ts ScreenMode). Everything else, including a
 *  mode added later, a missing screen and an unreadable page, counts as over. `connecting` shows while the other
 *  person's picture is missing, and the call may come back; it must not stay so at the end (checked after the hold). */
const STILL_ON = new Set(['direct', 'connecting']);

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
/** hang_up requests seen by Playwright's request listener, per side. */
const hangUpRequests: string[] = [];
/** Every chat_call_respond action sent during the call, so an end by another action is not missed. */
const respondActions: string[] = [];
/** hang_up sends seen by the in-page wrapper, with their stacks. */
const hangUpStacks: string[] = [];
/** Page lifecycle events of both sides. */
const breadcrumbs: string[] = [];
let answeredAt = 0;
const since = () => (answeredAt ? `+${Math.round((Date.now() - answeredAt) / 1000)} s` : 'before answer');

/** Logs the sender's stack for any fetch or beacon that names the hang_up action, plus lifecycle breadcrumbs. Bodies are
 *  never printed. */
const IN_PAGE_TRACE = () => {
  const bodyText = (b: unknown): string => (typeof b === 'string' ? b : b instanceof URLSearchParams ? b.toString() : '');
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const text = bodyText(init?.body);
    // A body that is not text (a Request object, a Blob) cannot be read here: its stack is logged too, marked as such.
    if (text.includes('hang_up') || (url.includes('chat_call_respond') && !text)) {
      console.log(`P1956-HANGUP ${document.visibilityState}${text ? '' : ' [body not readable]'} ${new Error('hang_up sent').stack ?? ''}`);
    }
    return orig(input, init);
  };
  const beacon = navigator.sendBeacon?.bind(navigator);
  if (beacon) {
    navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      if (String(url).includes('chat_call_respond') || bodyText(data).includes('hang_up')) {
        console.log(`P1956-HANGUP beacon ${new Error('hang_up beacon').stack ?? ''}`);
      }
      return beacon(url, data);
    };
  }
  // Page Lifecycle events fire on document (freeze and resume never reach window); the rest on window.
  for (const ev of ['visibilitychange', 'freeze', 'resume']) {
    document.addEventListener(ev, () => console.log(`P1956-CRUMB ${ev} ${document.visibilityState}`), true);
  }
  for (const ev of ['pagehide', 'beforeunload', 'online', 'offline']) {
    window.addEventListener(ev, () => console.log(`P1956-CRUMB ${ev} ${document.visibilityState}`), true);
  }
};

async function openAs(browser: Browser, user: TestUser, who: string, path: string): Promise<Page> {
  const context = await browser.newContext();
  contexts.push(context);
  await context.addInitScript(IN_PAGE_TRACE);
  context.on('request', (q) => {
    if (!q.url().includes('chat_call_respond')) return;
    const body = q.postData() ?? '';
    const action = /"p_action"\s*:\s*"([a-z_]+)"/.exec(body)?.[1] ?? 'unreadable';
    respondActions.push(`${who} ${since()} ${action}`);
    if (body.includes('hang_up')) hangUpRequests.push(`${who} ${since()}`);
  });
  const page = await context.newPage();
  page.on('console', (m) => {
    const t = m.text();
    if (t.startsWith('P1956-HANGUP')) hangUpStacks.push(`${who} ${since()}: ${t.slice(0, 4000)}`);
    else if (t.startsWith('P1956-CRUMB')) breadcrumbs.push(`${who} ${since()}: ${t.slice(12)}`);
  });
  page.on('pageerror', (e) => breadcrumbs.push(`${who} ${since()}: pageerror ${e.message.slice(0, 200)}`));
  page.on('crash', () => breadcrumbs.push(`${who} ${since()}: page crashed`));
  page.on('close', () => breadcrumbs.push(`${who} ${since()}: page closed`));
  page.on('framenavigated', (f) => { if (f === page.mainFrame() && answeredAt) breadcrumbs.push(`${who} ${since()}: navigated`); });
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

const screen = (p: Page) => p.getByTestId('call-screen');
const statusOf = (p: Page) => p.getByTestId('call-screen-status');
/** The screen's mode, or `error:<message>` when the page cannot be read (closed, crashed, navigating). */
const mode = (p: Page) => p.evaluate(() => document.querySelector('[data-testid="call-screen"]')?.getAttribute('data-mode') ?? 'gone')
  .catch((e: unknown) => `error:${String((e as Error).message).slice(0, 80)}`);
const over = (m: string) => !STILL_ON.has(m);
/** The hold's own clock: unlike page.waitForTimeout, it keeps running when a page has crashed or closed. */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const secondsOf = (t: string | null) => { const m = /^(\d{1,2}):(\d{2})/.exec(t ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1956-reproduce: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `LongCallA ${RUN}` });
  B = await createTestUser({ name: `LongCallB ${RUN}` });
  org = await createTestOrganization({ name: `Long call org ${RUN}` });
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
  fs.mkdirSync(SHOTS, { recursive: true });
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

test('a one-to-one video call nobody touches is still running after 10 minutes, on both sides and on the server', async ({ browser }) => {
  test.setTimeout(HOLD_MS + 8 * 60_000);
  const pageA = await openAs(browser, A, 'A (caller)', `/chats/c/${conv}`);
  const pageB = await openAs(browser, B, 'B (callee)', '/chats');
  await expect(pageA.getByTestId('chat-call-video')).toBeVisible({ timeout: 30_000 });
  await expect(pageB.getByTestId('chat-list')).toBeVisible({ timeout: 30_000 });

  await pageA.getByTestId('chat-call-video').click();
  const incoming = pageB.getByTestId('incoming-call');
  await expect(incoming).toBeVisible({ timeout: 45_000 });
  await pageB.getByTestId('incoming-accept').click();
  for (const p of [pageA, pageB]) {
    await expect(screen(p)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
    await expect(statusOf(p)).toHaveText(/^\d{1,2}:\d{2}/, { timeout: 60_000 });
  }
  answeredAt = Date.now();
  const timerAtStart = secondsOf(await statusOf(pageA).textContent());

  // Hold: check both sides every 15 s; a side that looks over is checked again 5 s later. Stop at the first real end.
  let endedAfterS: number | null = null;
  let endedModes = '';
  const seenModes = new Set<string>();
  while (Date.now() - answeredAt < HOLD_MS) {
    await sleep(CHECK_EVERY_MS);
    let [ma, mb] = [await mode(pageA), await mode(pageB)];
    seenModes.add(`A=${ma}`).add(`B=${mb}`);
    if (over(ma) || over(mb)) {
      await sleep(RECHECK_MS);
      [ma, mb] = [await mode(pageA), await mode(pageB)];
      if (over(ma) || over(mb)) {
        endedAfterS = Math.round((Date.now() - answeredAt) / 1000);
        // An unreadable page is named as such, never as an ended call.
        endedModes = `A=${ma} B=${mb}${[ma, mb].some((m) => m.startsWith('error:')) ? ' (a page could not be read: see breadcrumbs)' : ''}`;
        await pageA.screenshot({ path: `${SHOTS}/a-at-end.png` }).catch(() => undefined);
        await pageB.screenshot({ path: `${SHOTS}/b-at-end.png` }).catch(() => undefined);
        break;
      }
    }
  }
  await sleep(1_000); // late console and request events arrive before anything is read
  const { data: rows, error: rowsErr } = await supabaseAdmin.from('chat_calls').select('ended_at, end_reason').eq('conversation_id', conv);
  const report = () => [
    `ended after ${endedAfterS ?? '-'} s (${endedModes || 'not ended'}); modes seen: ${[...seenModes].join(' ')}`,
    `server rows: ${JSON.stringify(rows)}${rowsErr ? ` (read error: ${rowsErr.message})` : ''}`,
    `call actions sent: ${respondActions.join(' | ') || 'none'}`,
    `hang_up requests: ${hangUpRequests.join(' | ') || 'none'}`,
    `hang_up stacks:\n${hangUpStacks.join('\n') || 'none'}`,
    `breadcrumbs: ${breadcrumbs.join(' | ') || 'none'}`,
  ].join('\n');

  expect(rowsErr, report()).toBeNull();
  expect(rows?.length, report()).toBe(1);
  expect(endedAfterS, report()).toBeNull();
  expect(hangUpRequests, report()).toEqual([]);
  expect(rows?.[0]?.ended_at ?? null, report()).toBeNull();
  expect(rows?.[0]?.end_reason ?? null, report()).toBeNull();
  // Both sides are fully in the call at the end, not left in `connecting`, and both timers moved on by about the hold,
  // so a frozen page with a stale mode cannot pass.
  for (const [who, p] of [['A', pageA], ['B', pageB]] as const) {
    await expect.poll(() => mode(p), { timeout: 15_000, message: `${who} is not in the call at the end\n${report()}` }).toBe('direct');
    await expect.poll(async () => secondsOf(await statusOf(p).textContent()) ?? -1, {
      timeout: 15_000, message: `${who}'s timer did not run through the hold\n${report()}`,
    }).toBeGreaterThanOrEqual((timerAtStart ?? 0) + HOLD_MS / 1000 - 60);
  }
  expect(timerAtStart, report()).not.toBeNull();

  // Control: a pass above is worth something only if both records see a real hang-up. A presses End call: the request
  // listener and the stack wrapper must each record it from A, the server must end the call, and B must leave the call.
  await pageA.getByTestId('chat-call-leave').click();
  await expect.poll(() => hangUpRequests.filter((h) => h.startsWith('A (caller)')).length, {
    timeout: 30_000, message: `the request listener did not see the End call press: the hold result proves nothing\n${report()}`,
  }).toBeGreaterThan(0);
  await expect.poll(() => hangUpStacks.filter((h) => h.startsWith('A (caller)')).length, {
    timeout: 10_000, message: `the stack wrapper did not see the End call press: it could not have named a path\n${report()}`,
  }).toBeGreaterThan(0);
  await expect.poll(async () => {
    const { data, error } = await supabaseAdmin.from('chat_calls').select('end_reason').eq('conversation_id', conv);
    return error ? `error: ${error.message}` : data?.length === 1 ? data[0].end_reason : `rows: ${data?.length}`;
  }, { timeout: 30_000 }).toBe('hung_up');
  await expect.poll(() => mode(pageB).then(over), { timeout: 60_000, message: 'B stayed in the call after A ended it' }).toBe(true);
});
