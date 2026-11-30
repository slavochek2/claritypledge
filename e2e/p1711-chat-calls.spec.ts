/**
 * @file p1711-chat-calls.spec.ts
 * @description P1711: calls inside a chat in real Chromium, two simulated people against the real call engine on TEST.
 * Direct chats ring like Telegram (spec D19-D24): A presses Call, B's screen shows the incoming card, Accept connects them,
 * the call screen can be minimised to the green strip, End or Decline leaves a call line in the chat.
 * Chromium's stand-in microphone and camera are the "people". It spends real engine participant-minutes.
 * Set-up mirrors e2e/integration/p1711-room-calls.spec.ts (two users in one organisation, the chat's call switch on, both
 * on the founder-only allow list). Passes never reach test output; console errors are sanitised before they are kept.
 * Screenshots go to test-results/p1711-shots (git-ignored).
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1711-chat-calls.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, devices, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { signIn, RUN } from './helpers/test-chat';
import { ROOM_CALL_COPY } from '../src/app/pages/chat/call/call-room-copy';
import { CALL_HEADER_COPY, CALL_SCREEN_COPY, INCOMING_COPY } from '../src/app/pages/chat/call/call-screen-copy';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1711-shots';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

function clean(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/wss?:\/\/\S+/gi, '[url]')
    .replace(/eyJ[\w-]{10,}(\.[\w-]*)*/g, '[token]')
    .slice(0, 300);
}

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
const contexts: BrowserContext[] = [];
const consoleErrors: string[] = [];
// Every refused request, printed when a test fails: the browser's own line ("the server responded with a status of
// 410") names no address (review round 29: one such 410 failed the camera test with no way to tell where it came from).
// Our own function paths are kept whole; any other address only by its host, so no storage path reaches the output.
const refusedRequests: string[] = [];
// A room's recording endpoints answer 410 once the room has ended: the designed "stop recording" reply
// (src/app/contexts/room-capture-context.tsx, the hard stop). The ended-room test ends a room with recording on, so an
// upload already on its way gets it, depending on timing. Round 29 (Gemini 1, GLM 1, GLM 4): only a 410 from exactly
// that pair is expected; every other 410 is reported as unexpected by itself. Round 30 (Gemini 1-3, GLM 1, 3): the pair
// is matched by full address, and only within STOP_WINDOW_MS of pressing End, cleared when the next room starts.
function functionsBase(): string {
  try {
    const u = new URL(SUPABASE_URL);
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}/functions/v1/`;
  } catch {
    return 'no TEST address/functions/v1/'; // beforeAll refuses to run without a TEST address
  }
}
const FUNCTIONS_BASE = functionsBase();
const STOP_ENDPOINTS = new Set([`${FUNCTIONS_BASE}transcribe-slice`, `${FUNCTIONS_BASE}gcs-signed-url`]);
const STOP_WINDOW_MS = 30_000;
let roomEndedAt: number | null = null;
let stopReplies = 0;
const strayRefusals: string[] = [];

/** Changed (review round 5 run): which room each request was sent in, and when each room ended. The ended room's last
 *  upload can be answered only after the next room has started, which used to clear the window, so its 410 was reported as
 *  stray (seen twice, in the room test's 1280 -> 375 step). A stop reply now counts when the room its request was sent in
 *  has ended, within STOP_WINDOW_MS of that End. A 410 to a request from the room still running fails, as before. */
let roomNumber = 0;
// Changed (review round 43, Codex 3): only the page that runs the rooms (A's) sends requests in a room. A request from any
// other page counts as room 0, which never ends, so its 410 always fails rather than pass as a stop reply.
let roomPage: Page | null = null;
const roomEnds = new Map<number, number>();
const sentInRoom = new WeakMap<object, number>();
function stopReplyExpected(request: object): boolean {
  const ended = roomEnds.get(sentInRoom.get(request) ?? 0);
  return ended !== undefined && Date.now() - ended <= STOP_WINDOW_MS;
}

function watch(page: Page) {
  page.on('request', (q) => sentInRoom.set(q, page === roomPage ? roomNumber : 0));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(clean(m.text()));
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${clean(e.message)}`));
  page.on('response', (r) => {
    if (r.status() < 400) return;
    let label = 'unparsed address';
    let address = '';
    try {
      const u = new URL(r.url());
      address = `${u.origin}${u.pathname}`;
      label = address.startsWith(FUNCTIONS_BASE) ? u.pathname : u.host;
    } catch { /* label stays generic */ }
    refusedRequests.push(`${r.status()} ${label}`);
    if (r.status() !== 410) return;
    if (stopReplyExpected(r.request()) && STOP_ENDPOINTS.has(address)) stopReplies += 1;
    // Diagnostic only (review round 4 run): the message says when the stray 410 came, so a late upload from an earlier
    // room can be told apart from a real refusal. Which refusals fail is unchanged.
    else strayRefusals.push(`refused 410 ${label} (sent in room ${sentInRoom.get(r.request()) ?? '?'}, now room ${roomNumber}, ${roomEndedAt === null ? 'running' : `${Math.round((Date.now() - roomEndedAt) / 1000)} s after End`})`);
  });
}

/**
 * Console errors less one 410 line per expected stop reply, plus every 410 that was not one. A 410 from anywhere else,
 * or from that pair before a room ended, fails even when an expected stop reply could have hidden its console line.
 */
function unexpectedErrors(): string[] {
  let expected = stopReplies;
  const rest = consoleErrors.filter((e) => {
    // Chrome's own network line only (round 30, GLM 5): an app error that merely quotes a 410 still fails.
    if (expected > 0 && /^Failed to load resource: the server responded with a status of 410\b/.test(e)) {
      expected -= 1;
      return false;
    }
    return true;
  });
  return [...rest, ...strayRefusals];
}

async function openAs(browser: Browser, user: TestUser, path: string): Promise<Page> {
  const context = await browser.newContext();
  contexts.push(context);
  const page = await context.newPage();
  watch(page);
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

// D22: a direct chat's header has Call and Video call, both of which ring. The callee learns of a ring over its signal path
// (realtime with a poll behind it), so every wait for the other side is at least 45 s.
const RING_WAIT = 45_000;
const TIMER = /^\d{1,2}:\d{2}/;
const TIMER_IN_TEXT = /\d{1,2}:\d{2}/; // the strip reads "Name · mm:ss"
const tiles = (p: Page) => p.getByTestId('call-tile');
const control = (p: Page) => p.getByTestId('chat-call-control');
const videoControl = (p: Page) => p.getByTestId('chat-call-video');
const screen = (p: Page) => p.getByTestId('call-screen');
const statusOf = (p: Page) => p.getByTestId('call-screen-status');
const bar = (p: Page) => p.getByTestId('call-bar');
const callLines = (p: Page) => p.getByTestId('call-line');

let pageA: Page;
let pageB: Page;
let browserRef: Browser;

/** In-app navigation: the call keeps running (a full load would end it), and the call screen minimises on any navigation. */
const inApp = (page: Page, path: string) =>
  page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);

/** Opens the call screen from the strip when it is minimised. */
async function openScreen(page: Page) {
  // Changed (round 41, Codex 3): Return has its own time limit, as End and OK do.
  if (!(await screen(page).isVisible())) await page.getByTestId('call-bar-return').click({ timeout: 15_000 });
  await expect(screen(page)).toBeVisible({ timeout: 15_000 });
}

/** The call is over on this side: the screen is gone, or it shows the ended message (then OK dismisses it). */
async function expectLeftCall(page: Page, label: string) {
  // Changed (round 33 run): one read in the page. A count and then getAttribute raced the screen closing between them, and
  // getAttribute then waited, with no time limit of its own, for a screen that never came back, so the poll never answered.
  // The check itself is unchanged.
  await expect.poll(() => page.evaluate(() => {
    const el = document.querySelector('[data-testid="call-screen"]');
    if (!el) return 'gone';
    return el.getAttribute('data-mode') === 'ended' ? 'ended' : 'in';
  }), { timeout: 60_000, message: label }).not.toBe('in');
  if ((await screen(page).count()) > 0) {
    // Changed (round 39, Codex 2): OK has its own time limit, so a leave check cannot outlast the test.
    // Changed (round 40, Gemini 2): a screen that closes between the count and the click is not a failure; the check
    // below still requires it gone. A screen still there keeps the click's own error (round 41, Gemini 3, Codex 4).
    await page.getByTestId('call-screen-ok').click({ timeout: 15_000 }).catch(async (err: unknown) => {
      if ((await screen(page).count()) > 0) throw err;
    });
    await expect(screen(page)).toHaveCount(0, { timeout: 15_000 });
  }
  await expect(bar(page)).toHaveCount(0, { timeout: 15_000 });
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1711-chat-calls: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  A = await createTestUser({ name: `ChatCallA ${RUN}` });
  B = await createTestUser({ name: `ChatCallB ${RUN}` });
  org = await createTestOrganization({ name: `Chat call org ${RUN}` });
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
  test.setTimeout(240_000);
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
    // End any call left running for the chat (the sweep removes the engine room), then delete its rows.
    await step('end calls', () => supabaseAdmin.from('chat_calls')
      .update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null));
    await step('delete calls', () => supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv));
  }
  if (ids.length) await step('allow list', () => supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  if (conv) await step('dm chat', () => supabaseAdmin.from('chat_conversations').delete().eq('id', conv));
  if (org) {
    const id = org.id;
    await step('org chat', () => supabaseAdmin.from('chat_conversations').delete().eq('org_id', id));
    await step('org', () => supabaseAdmin.from('organization').delete().eq('id', id));
  }
  // Review round 12 (Gemini 4): the room test opens transcription rooms as A. Deleting A would cascade only the member
  // rows and orphan the rooms, and A's room sessions block the profile delete; remove both first (as p1275 does).
  if (A) {
    // A is created by this run and only ever starts new rooms (it never joins one by code), so its memberships are exactly
    // the rooms this run made. A failed lookup is a cleanup failure, not an empty list (review round 13, Codex 8).
    // Changed (review round 46, Codex 3): the lookup runs inside a guarded step, so a lookup that throws is recorded and the
    // rest of the cleanup still runs. It is cancelled after 20 seconds, so a lookup that never answers cannot use up the
    // cleanup's time (round 47, Codex 2).
    let roomIds: string[] = [];
    const ownerId = A.user.id;
    await step('room lookup', async () => {
      const r = await supabaseAdmin.from('transcribe_room_members').select('room_id').eq('profile_id', ownerId)
        .abortSignal(AbortSignal.timeout(20_000));
      roomIds = (r.data ?? []).map((m) => m.room_id as string);
      return r;
    });
    // Changed (review round 45, Codex 4): one filtered delete for all the rooms, never one request per room.
    if (roomIds.length) await step('rooms', () => supabaseAdmin.from('transcribe_rooms').delete().in('id', roomIds));
    await step('room sessions', () => supabaseAdmin.from('clarity_sessions').delete().eq('creator_profile_id', A.user.id));
  }
  for (const [i, u] of [A, B].entries()) {
    if (u) await step(`user ${i + 1}`, () => deleteTestUser(u.user.id));
  }
  if (failures.length) throw new Error(`p1711-chat-calls cleanup failed at: ${failures.join(', ')}`);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus && (consoleErrors.length || refusedRequests.length)) {
    console.log(`P1711 console errors so far: ${consoleErrors.slice(0, 6).join(' | ')}`);
    console.log(`P1711 refused requests so far: ${refusedRequests.slice(-8).join(' | ') || 'none'}; stop replies: ${stopReplies}`);
  }
});

test('smoke: the chat page loads signed in with the Call and Video call buttons and no console errors', async () => {
  pageA = await openAs(browserRef, A, `/chats/c/${conv}`);
  await expect(pageA.getByTestId('composer')).toBeVisible({ timeout: 30_000 });
  await expect(control(pageA)).toBeVisible({ timeout: 30_000 });
  await expect(control(pageA)).toHaveAttribute('aria-label', CALL_HEADER_COPY.call);
  await expect(videoControl(pageA)).toBeVisible();
  await expect(videoControl(pageA)).toHaveAttribute('aria-label', CALL_HEADER_COPY.videoCall);
  expect(unexpectedErrors()).toEqual([]);
});

// Changed from "A presses Call and joins a running call as a panel" (P1711 D19-D22): a direct chat now rings. The callee
// is not in the chat (on the chat list) and answers from the incoming card; the old inline panel and the "Join" button
// for the other person no longer exist in a direct chat.
test('A presses Call and the screen rings; B sees the incoming card, accepts, and both are in the call with a timer', async () => {
  // B is on the chat list, signed in and listening, before A rings.
  pageB = await openAs(browserRef, B, '/chats');
  await expect(pageB.getByTestId('chat-list')).toBeVisible({ timeout: 30_000 });
  await control(pageA).click();
  await expect(screen(pageA)).toBeVisible({ timeout: 30_000 });
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'ringing');
  await expect(statusOf(pageA)).toHaveText(new RegExp(`^(${CALL_SCREEN_COPY.calling}|${CALL_SCREEN_COPY.ringing})$`), { timeout: 30_000 });
  await expect(pageA.getByTestId('call-cancel')).toBeVisible();

  const incoming = pageB.getByTestId('incoming-call');
  await expect(incoming).toBeVisible({ timeout: RING_WAIT });
  await expect(incoming).toContainText(A.name);
  await pageB.getByTestId('incoming-accept').click();

  for (const p of [pageA, pageB]) {
    await expect(screen(p)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
    await expect(statusOf(p)).toHaveText(TIMER, { timeout: 60_000 });
  }
  await expect(incoming).toHaveCount(0);
  // Direct mode shows the other person large (and a self-view only with a camera): the group grid's tiles are not drawn
  // (CallStage.tsx), so "two tiles" is not asserted; both sides show the in-call controls instead.
  for (const p of [pageA, pageB]) {
    await expect(tiles(p)).toHaveCount(0);
    await expect(p.getByTestId('chat-call-mute')).toBeVisible();
    await expect(p.getByTestId('chat-call-leave')).toHaveAccessibleName(CALL_SCREEN_COPY.endCall);
  }
  expect(unexpectedErrors()).toEqual([]);
});

test('screenshots at 1280, 375 and 320 widths with no horizontal overflow', async () => {
  for (const [width, height] of [[1280, 800], [375, 700], [320, 700]] as const) {
    await pageA.setViewportSize({ width, height });
    await expect.poll(() => pageA.evaluate(() => window.innerWidth)).toBe(width);
    await expect(screen(pageA)).toBeVisible();
    await expect(screen(pageA)).toHaveAttribute('data-mode', 'direct');
    // Changed: the tile-overlap check is gone with the tiles (direct mode draws none). Each in-call control must sit
    // inside the window instead, and the screen must not scroll sideways. Changed (review round 31, Codex 4): Transcribe
    // too, which arrives with its own code, so it is waited for first.
    await expect(pageA.getByTestId('call-transcribe')).toBeVisible();
    const controls = ['call-minimise', 'chat-call-mute', 'chat-call-camera', 'call-chat', 'call-transcribe', 'chat-call-leave'];
    const placed: Array<{ id: string; x: number; y: number; width: number; height: number }> = [];
    for (const id of controls) {
      const box = await pageA.getByTestId(id).boundingBox();
      expect(box, `${id} has a box at ${width}`).not.toBeNull();
      expect(box!.x, `${id} left edge at ${width}`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${id} right edge at ${width}`).toBeLessThanOrEqual(width + 0.5);
      // New (review round 33, Codex 4): inside the window top to bottom too.
      expect(box!.y, `${id} top edge at ${width}`).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height, `${id} bottom edge at ${width}`).toBeLessThanOrEqual(height + 0.5);
      placed.push({ id, ...box! });
    }
    // New (review round 34, Codex 4): the control itself is what a tap at its centre lands on, read in this same layout in
    // one pass, before anything scrolls. A layer laid over a control fails here even when it overlaps none of the others.
    // (Round 33's trial clicks stay below as actionability checks, but they may scroll first, so they are not this check.)
    const missed = await pageA.evaluate((ids) => ids.filter((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!el) return true;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !hit || !el.contains(hit);
    }), controls);
    expect(missed, `controls a tap at the centre does not reach at ${width}`).toEqual([]);
    for (const id of controls) await pageA.getByTestId(id).click({ trial: true, timeout: 5_000 });
    // New (review round 32, Codex 4): no two controls cover each other, so each one is its own target to press.
    for (const [i, a] of placed.entries()) {
      for (const b of placed.slice(i + 1)) {
        const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(across > 0.5 && down > 0.5, `${a.id} and ${b.id} overlap at ${width}`).toBe(false);
      }
    }
    const overflow = await pageA.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
    expect(overflow.scroll, `page scrollWidth at ${width}`).toBeLessThanOrEqual(overflow.inner);
    const box = await screen(pageA).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x, 'screen left edge').toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `screen right edge at ${width}`).toBeLessThanOrEqual(width + 0.5);
    // New (review round 5, Codex 6): the screen reaches the right edge, with no page gutter left beside it.
    expect(box!.width, `screen fills the width at ${width}`).toBeGreaterThanOrEqual(width - 0.5);
    await pageA.screenshot({ path: `${SHOTS}/chat-call-${width}.png` });
    expect(fs.existsSync(`${SHOTS}/chat-call-${width}.png`)).toBe(true);
  }
  await pageA.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => pageA.evaluate(() => window.innerWidth)).toBe(1280);
});

// Changed from "A moves to the chats list: the bar shows" (D24): the call screen covers the page, so A first minimises it;
// the strip then follows A to every page, the chat list marks the chat, and Return / Escape move between screen and strip.
test('A minimises: the strip shows with the timer, follows to the chat list, Return reopens, Escape minimises again', async () => {
  await screen(pageA).getByTestId('call-minimise').click();
  await expect(screen(pageA)).toHaveCount(0);
  await expect(bar(pageA)).toBeVisible();
  await expect(pageA.getByTestId('call-bar-label')).toContainText(TIMER_IN_TEXT);
  await expect(pageA.getByTestId('call-bar-label')).toContainText(B.name);

  await inApp(pageA, '/chats');
  await expect(pageA).toHaveURL(/\/chats\/?$/);
  await expect(bar(pageA)).toBeVisible({ timeout: 15_000 });
  await expect(pageA.getByTestId('chat-row-call').first()).toBeVisible({ timeout: 15_000 });
  // Review round 7 (Opus H1): the strip's start must be the topmost thing at its own point, and the page must not scroll.
  const onTop = await pageA.getByTestId('call-bar-label').evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + 4, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  });
  expect(onTop, 'the call bar label is covered').toBe(true);
  expect(await pageA.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1);

  await pageA.getByTestId('call-bar-return').click();
  await expect(screen(pageA)).toBeVisible();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'direct');
  await expect(bar(pageA)).toHaveCount(0);
  await pageA.keyboard.press('Escape');
  await expect(screen(pageA)).toHaveCount(0);
  await expect(bar(pageA)).toBeVisible();
  await expect(statusOf(pageB)).toHaveText(TIMER); // the call kept running for B throughout
});

// Review round 9 (Gemini 1): /live and /transcribe size themselves to the screen, and the layout gives them no top padding
// (they clear the fixed nav themselves). A bar drawn at the top of the layout's column sat under the nav there, and pushed
// the screen's bottom out of view (the column clips, it does not scroll). On each, the bar must be the topmost thing at its
// label, and the screen's own bottom must stay inside the window. Navigation is in-app, so the call keeps running; the
// call screen is already minimised (and any navigation minimises it).
test('the bar on the full-screen pages (/live, /transcribe): not covered, and the screen keeps its bottom', async () => {
  for (const width of [1280, 375]) {
    await pageA.setViewportSize({ width, height: width === 375 ? 740 : 800 });
    await expect.poll(() => pageA.evaluate(() => window.innerWidth)).toBe(width);
    for (const path of ['/transcribe', '/live']) {
      await inApp(pageA, path);
      await expect(pageA).toHaveURL(new RegExp(`${path}/?$`));
      // The page's own screen, not its loader: earlier runs measured the loader (/live) and a blank page (/transcribe). A
      // positive anchor per page; "no loader yet" passed before the lazy page had mounted, and "a button" matched the bar's.
      if (path === '/transcribe') await expect(pageA.getByTestId('transcribe-consent-screen')).toBeVisible({ timeout: 20_000 });
      else await expect(pageA.getByRole('heading', { name: 'Clarity Session' })).toBeVisible({ timeout: 20_000 });
      await expect(pageA.locator('main').getByRole('img', { name: 'Loading' })).toHaveCount(0);
      await expect(bar(pageA), `${path} at ${width}`).toBeVisible({ timeout: 15_000 });
      const label = pageA.getByTestId('call-bar-label');
      await expect(label).toBeVisible();
      await expect(label).toContainText(TIMER_IN_TEXT);
      const onTop = await label.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + 4, r.top + r.height / 2);
        return !!hit && (hit === el || el.contains(hit));
      });
      expect(onTop, `the call bar label is covered on ${path} at ${width}`).toBe(true);
      const overflow = await pageA.evaluate(() => {
        const main = document.querySelector('main');
        const page = main?.lastElementChild;
        return page ? Math.round(page.getBoundingClientRect().bottom - window.innerHeight) : 0;
      });
      expect(overflow, `the bottom of ${path} at ${width} is pushed out of view`).toBeLessThanOrEqual(1);
      await pageA.screenshot({ path: `${SHOTS}/bar-${path.slice(1)}-${width}.png` });
    }
  }
  await pageA.setViewportSize({ width: 1280, height: 800 });
  await inApp(pageA, `/chats/c/${conv}`);
  // In its own chat the call's header button is "Return to call" (D24).
  await expect(pageA.getByTestId('chat-call-return')).toBeVisible({ timeout: 15_000 });
});

// Review round 11 (Codex 9): the consent screen alone does not prove the room keeps its bottom: the running and ended
// views carry a shrinkable transcript list and their own controls. In the call, A joins a room at each width (the room
// shares the call's microphone, P1688), then stops it. Each view: the bar's label, the view's control and the transcript's
// bottom edge are on screen and not covered (the bottom nav on a phone would cover them).
// Changed: the bar's buttons are now the icon buttons call-bar-return (the name and timer) and call-bar-end (aria-label
// "End call" in a direct call, D24), found by test id; the old "Return" / "Leave" text buttons are gone.
test('the bar over the running and ended room: its control and the transcript bottom stay on screen', async () => {
  // The element's own box is inside the viewport, and the point at its centre (or just above its bottom edge) is the
  // element itself, not something drawn over it.
  const uncovered = (testId: string, at: 'centre' | 'bottom') =>
    pageA.getByTestId(testId).first().evaluate((el, where) => {
      const r = el.getBoundingClientRect();
      const y = where === 'centre' ? r.top + r.height / 2 : r.bottom - 4;
      const hit = document.elementFromPoint(r.left + r.width / 2, y);
      return { inView: r.top >= 0 && r.bottom <= window.innerHeight + 1, onTop: !!hit && (hit === el || el.contains(hit)) };
    }, at);
  // Review round 15 (Codex 7): the bar's Return and End are pressable in the room, not only visible: inside the
  // viewport, and the point at each centre is the button itself.
  const barButtonsPressable = async (where: string) => {
    for (const id of ['call-bar-return', 'call-bar-end']) {
      const at = await pageA.getByTestId(id).evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { inView: r.left >= 0 && r.right <= window.innerWidth + 1 && r.top >= 0 && r.bottom <= window.innerHeight + 1, onTop: !!hit && (hit === el || el.contains(hit)) };
      });
      expect(at, `${where}: ${id}`).toEqual({ inView: true, onTop: true });
    }
  };
  // 320 too (review round 15, Codex 7): the narrowest phone is where the bar wraps.
  for (const width of [1280, 375, 320]) {
    await pageA.setViewportSize({ width, height: width === 1280 ? 800 : 740 });
    await expect.poll(() => pageA.evaluate(() => window.innerWidth)).toBe(width);
    await inApp(pageA, '/transcribe');
    await expect(pageA.getByTestId('transcribe-consent-screen')).toBeVisible({ timeout: 20_000 });
    // Test changed (merge of P1722): the room's consent checkbox is gone (P1722, "no checkbox"), so Join alone starts it.
    roomEndedAt = null; // a new room is running: a 410 from its uploads is not expected
    roomNumber += 1; // requests from here on belong to this room (review round 5 run)
    roomPage = pageA;
    await pageA.getByTestId('transcribe-join-button').click();
    await expect(pageA.getByTestId('transcribe-end-session-button'), `running room at ${width}`).toBeVisible({ timeout: 30_000 });
    await expect(pageA.getByTestId('call-bar').getByTestId('call-bar-label')).toBeVisible();
    // Review round 12 (Codex 10): the label keeps a usable width and every bar button stays inside the viewport. A bar
    // that stopped wrapping would squeeze the label or push a button off a phone screen.
    const fit = await pageA.getByTestId('call-bar').first().evaluate((el) => ({
      label: el.querySelector('[data-testid="call-bar-label"]')?.getBoundingClientRect().width ?? 0,
      count: el.querySelectorAll('button').length,
      buttons: [...el.querySelectorAll('button')].every((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.right <= window.innerWidth + 1;
      }),
    }));
    // Review round 13 (Opus L4): an empty bar or a hidden button would pass the check below vacuously. Round 14 (Codex 8,
    // Gemini 5): both of the bar's actions are named, so losing either one fails.
    expect(fit.count, `bar has its buttons at ${width}`).toBeGreaterThan(0);
    // Review round 4 (visual QA): at 320 a long name hid the timer inside the truncated label. The timer ends inside the
    // label's own box at every width, so it is never cut off.
    const timer = await pageA.getByTestId('call-bar').first().evaluate((el) => {
      const label = el.querySelector('[data-testid="call-bar-label"]')?.getBoundingClientRect();
      const status = el.querySelector('[data-testid="call-bar-status"]')?.getBoundingClientRect();
      return { shown: !!label && !!status && status.width > 0 && status.right <= label.right + 1 };
    });
    expect(timer, `timer visible at ${width}`).toEqual({ shown: true });
    await expect(pageA.getByTestId('call-bar-return'), `return at ${width}`).toBeVisible();
    await expect(pageA.getByTestId('call-bar-end'), `end at ${width}`).toBeVisible();
    await expect(pageA.getByTestId('call-bar-end')).toHaveAttribute('aria-label', CALL_SCREEN_COPY.endCall);
    await expect(pageA.getByTestId('call-bar-mute')).toHaveAttribute('aria-label', new RegExp(`^(${ROOM_CALL_COPY.mute}|${ROOM_CALL_COPY.unmute})$`));
    expect(fit.label, `bar label width at ${width}`).toBeGreaterThanOrEqual(120);
    // Review round 13 (Codex 9): the room keeps an 8px gap below the bar while it shows (the gap applies only then).
    const gap = await pageA.getByTestId('call-bar').first().evaluate((el) => {
      const wrap = el.closest('[class*="has-"]');
      return wrap ? getComputedStyle(wrap).marginBottom : 'no wrapper';
    });
    expect(gap, `gap below the bar at ${width}`).toBe('8px');
    expect(fit.buttons, `bar buttons inside the viewport at ${width}`).toBe(true);
    for (const [id, at] of [['call-bar-label', 'centre'], ['transcribe-end-session-button', 'centre'], ['transcribe-chat', 'bottom']] as const) {
      expect(await uncovered(id, at), `running room at ${width}: ${id}`).toEqual({ inView: true, onTop: true });
    }
    await barButtonsPressable(`running room at ${width}`);
    await pageA.screenshot({ path: `${SHOTS}/room-running-${width}.png` });
    roomEndedAt = Date.now(); // from here a recording upload may be told to stop (410); see STOP_ENDPOINTS
    roomEnds.set(roomNumber, roomEndedAt);
    await pageA.getByTestId('transcribe-end-session-button').click();
    await expect(pageA.getByTestId('transcribe-ended-banner'), `ended room at ${width}`).toBeVisible({ timeout: 30_000 });
    await expect(pageA.getByTestId('call-bar').getByTestId('call-bar-label')).toBeVisible();
    for (const [id, at] of [['call-bar-label', 'centre'], ['transcribe-ended-banner', 'centre'], ['transcribe-chat', 'bottom']] as const) {
      expect(await uncovered(id, at), `ended room at ${width}: ${id}`).toEqual({ inView: true, onTop: true });
    }
    await barButtonsPressable(`ended room at ${width}`);
    await pageA.screenshot({ path: `${SHOTS}/room-ended-${width}.png` });
    // Leave the room page, so the next width starts at its consent screen (the same URL again keeps the ended view).
    await inApp(pageA, `/chats/c/${conv}`);
    await expect(pageA.getByTestId('chat-call-return')).toBeVisible({ timeout: 15_000 });
  }
  await pageA.setViewportSize({ width: 1280, height: 800 });
  await inApp(pageA, `/chats/c/${conv}`);
  await expect(pageA.getByTestId('chat-call-return')).toBeVisible({ timeout: 15_000 });
});

// Review round 19 (Codex 9): sound and video are both in the first release, and nothing proved video reached the other
// side. The fake camera (launch flags above) is turned on by A: B sees A's picture large (call-remote) playing real frames;
// turned off, it goes back to the avatar on both sides.
// Changed: the direct call has no per-person tiles; A's own picture is `call-self-view`, B sees A in `call-remote`. The
// camera button has no data-camera-on any more: its accessible name says the state (turn on / turn off / starting).
test("camera: A turns it on and B sees A's video playing; A turns it off and the video goes on both sides", async () => {
  await openScreen(pageA);
  await openScreen(pageB);
  const cam = pageA.getByTestId('chat-call-camera');
  const remoteVideo = pageB.locator('[data-testid="call-remote"] video');
  const selfVideo = pageA.locator('[data-testid="call-self-view"] video');
  const shown = (v: ReturnType<Page['locator']>) => v.first().evaluate((el) => {
    const m = el as HTMLVideoElement;
    return m.readyState >= 2 && !m.paused && m.videoWidth > 0;
  });
  // Review round 20 (Codex 5): a size is known after one frame, so B's video must also keep playing new frames.
  const played = () =>
    remoteVideo.first().evaluate((v) => {
      // Round 21 (Codex 6): dropped frames count in the total, so a frozen picture could pass; only shown frames count.
      const q = (v as HTMLVideoElement).getVideoPlaybackQuality();
      return q.totalVideoFrames - q.droppedVideoFrames;
    });
  await expect(cam).toHaveAttribute('aria-label', ROOM_CALL_COPY.turnCameraOn);
  await expect(pageB.getByTestId('call-remote')).toHaveCount(0);
  await expect(pageA.getByTestId('call-self-view')).toHaveCount(0);
  // Review round 20 (Codex 6, metered-services rule 6): the camera is on for at most six 15-second waits (90 s), and is
  // turned off in `finally` when one of them fails, so the run's camera budget holds (spec: Cost, test run). Round 21
  // (Gemini 6): `finally` first waits up to 15 s for a camera still starting, then turns it off and waits until it is off,
  // so a failed wait cannot leave a late camera on behind the next test (at most seven waits, under 2 minutes).
  await cam.click();
  try {
    await expect(cam).toHaveAttribute('aria-label', ROOM_CALL_COPY.turnCameraOff, { timeout: 15_000 });
    await expect(selfVideo).toHaveCount(1, { timeout: 15_000 });
    await expect(remoteVideo).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => shown(selfVideo), { timeout: 15_000 }).toBe(true);
    await expect.poll(() => shown(remoteVideo), { timeout: 15_000 }).toBe(true);
    const seen = await played();
    await expect.poll(played, { timeout: 15_000 }).toBeGreaterThan(seen + 10);
  } finally {
    await expect(cam).not.toHaveAttribute('aria-busy', 'true', { timeout: 15_000 }).catch(() => undefined);
    if ((await cam.getAttribute('aria-label').catch(() => null)) === ROOM_CALL_COPY.turnCameraOff) {
      await cam.click();
      await expect(cam).toHaveAttribute('aria-label', ROOM_CALL_COPY.turnCameraOn, { timeout: 30_000 }).catch(() => undefined);
    }
  }
  await expect(cam).toHaveAttribute('aria-label', ROOM_CALL_COPY.turnCameraOn, { timeout: 30_000 });
  await expect(pageA.getByTestId('call-self-view')).toHaveCount(0, { timeout: 30_000 });
  await expect(pageB.getByTestId('call-remote')).toHaveCount(0, { timeout: 30_000 });
  expect(unexpectedErrors()).toEqual([]);
});

// New (D24): on desktop the Chat button opens the call's chat in a 360 px panel beside the call, and pressing it again
// closes it (on a phone it minimises and navigates instead, which the 375 width is not asked to prove here).
test('desktop: Chat opens the chat panel with the composer beside the call, and pressing it again closes it', async () => {
  await pageA.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => pageA.evaluate(() => window.innerWidth)).toBe(1280);
  await openScreen(pageA);
  const panelA = pageA.getByTestId('call-chat-panel');
  await expect(panelA).toHaveCount(0);
  await pageA.getByTestId('call-chat').click();
  await expect(panelA).toBeVisible({ timeout: 15_000 });
  await expect(panelA.getByTestId('composer')).toBeVisible({ timeout: 30_000 });
  await expect(pageA.getByTestId('call-chat')).toHaveAttribute('aria-label', new RegExp(`^${CALL_SCREEN_COPY.closeChat}`));
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'direct');
  await pageA.screenshot({ path: `${SHOTS}/chat-panel-1280.png` });
  // Added after the Opus review of round 5c (M-B): a dialog the chat panel opens is drawn above the call screen. At the
  // screen's old z-70 it opened hidden behind it and blocked every click; toBeVisible alone cannot see that, so the test
  // asks the page what is on top at the dialog's centre.
  // Test changed (merge of P1722): P1722 removed the first-time explanation box this step opened, so a Transcribe press
  // now starts recording at once. The same layering is proved with a real dialog the panel opens: its composer's Attach
  // (review round 109, Gemini merge 3). The panel has no header menu: the call screen's own top bar stands in for it (D24).
  const onTopAtCentre = (el: Element) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit);
  };
  await panelA.getByRole('button', { name: 'Attach' }).click();
  const attach = pageA.getByRole('dialog', { name: 'Attach' });
  await expect(attach).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => attach.evaluate(onTopAtCentre), { message: 'the chat panel\'s dialog is on top of the call screen' }).toBe(true);
  // The dialog fades in: the picture is taken once it has settled, not halfway transparent over the call.
  // A cancelled animation rejects `finished` (AbortError); it has stopped either way.
  await attach.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))));
  await pageA.screenshot({ path: `${SHOTS}/chat-panel-dialog-1280.png` });
  // Escape closes the dialog only and leaves the call screen up (review round 110, Gemini 1 and 6).
  await pageA.keyboard.press('Escape');
  await expect(attach).toHaveCount(0);
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'direct');
  await expect(panelA).toBeVisible();
  await pageA.getByTestId('call-chat').click();
  await expect(panelA).toHaveCount(0);
  await expect(screen(pageA)).toBeVisible();
});

// Added (founder UAT, 2026-11-27): a call started or reopened on the chats home kept the address /chats, and a Clarify there
// did nothing in the call ("couldn't press Clarify in the beginning"); and the Mirror in the call's panel took only its
// content's height, so it did not scroll and its input sat mid-panel ("can't scroll down"). Both are checked here.
test('desktop: Clarify in the call\'s panel, on the chats home, opens the Mirror there with its input at the bottom', async () => {
  test.setTimeout(180_000);
  await pageA.setViewportSize({ width: 1280, height: 800 });
  await openScreen(pageA);
  await pageA.getByTestId('call-minimise').click();
  await pageA.locator('a[href="/chats"]').first().click();
  await expect(pageA).toHaveURL(/\/chats(\?|$)/);
  await openScreen(pageA);
  await pageA.getByTestId('call-chat').click();
  const panelA = pageA.getByTestId('call-chat-panel');
  // The chat's own composer; the Mirror's thread brings a second one into the panel (review round 116, GLM 8).
  const box = panelA.getByTestId('composer').first().locator('textarea');
  await expect(box).toBeVisible({ timeout: 30_000 });
  const words = `clarify me ${Date.now()}`;
  await box.fill(words);
  await box.press('Enter');
  const message = panelA.getByText(words).last();
  await expect(message).toBeVisible({ timeout: 15_000 });
  await message.hover();
  // The button is named for whose mirror it is ("Clarify with your mirror agent"), so it is found by its test id.
  await panelA.getByTestId('clarify-button').first().click();
  const thread = panelA.getByTestId('thread-panel');
  await expect(thread).toBeVisible({ timeout: 30_000 });
  await expect(pageA).toHaveURL(/\/chats\?clarify=/);
  const input = thread.getByTestId('composer');
  await expect(input).toBeVisible({ timeout: 30_000 });
  // The input sits at the panel's bottom, not under the last message, and the thread stays inside the panel, so a long
  // thread scrolls there instead of running past it. Both boxes must exist, and a negative gap (an input below the panel)
  // fails too (review round 116, Codex 7).
  await expect.poll(async () => {
    const [i, t, p] = await Promise.all([input.boundingBox(), thread.boundingBox(), panelA.boundingBox()]);
    if (!i || !t || !p) return 'a box is missing';
    const gap = Math.round(p.y + p.height - (i.y + i.height));
    const overflow = Math.round(t.y + t.height - (p.y + p.height));
    return gap >= 0 && gap <= 4 && overflow <= 1 ? 'at the bottom' : `input gap ${gap}, thread overflow ${overflow}`;
  }, { message: 'the Mirror input at the panel bottom, its thread inside the panel' }).toBe('at the bottom');
  // Added (round 124 visual QA): the screenshot caught the thread still loading; the Mirror's thread must finish loading in
  // the call's panel, and the picture shows it settled.
  await expect(thread.getByRole('status', { name: 'Loading messages' })).toHaveCount(0, { timeout: 20_000 });
  await pageA.screenshot({ path: `${SHOTS}/call-mirror-1280.png` });
  // Added (review round 117, Codex 8): the thread scrolls once its content overflows ("can't scroll down"). Content taller
  // than the panel is a spacer put into the thread's own scroll area, not many real messages: each Mirror message can bring
  // an agent reply, which is AI spend. The area must scroll, and the input must stay at the panel's bottom meanwhile.
  const scroller = thread.getByTestId('message-scroller');
  await expect(scroller).toBeVisible({ timeout: 30_000 });   // the thread's messages loaded, not its skeleton
  // The person's own wheel, not a script setting scrollTop: a script scrolls even a box with overflow hidden, which a person
  // cannot scroll (review round 118, Codex 7).
  const size = await scroller.evaluate((area) => {
    const spacer = document.createElement('div');
    spacer.style.height = '3000px';
    spacer.dataset.testid = 'e2e-spacer';
    area.prepend(spacer);
    area.scrollTop = 0;
    return `height ${area.scrollHeight}/${area.clientHeight}, overflow ${getComputedStyle(area).overflowY}`;
  });
  // The list keeps its bottom in view, so it moves itself down to the newest message once the spacer is in: wait for that,
  // then scroll UP with the wheel. A position the app set is never mistaken for the person scrolling (the first version of
  // this check passed with the list's overflow hidden, round 118 control).
  const top = () => scroller.evaluate((area) => Math.round(area.scrollTop));
  let settled = -1;
  await expect.poll(async () => {
    const now = await top();
    const same = now === settled && now > 0;
    settled = now;
    return same;
  }, { message: `the thread settles at its bottom with content taller than the panel (${size})`, timeout: 10_000 }).toBe(true);
  const areaBox = await scroller.boundingBox();
  expect(areaBox, 'the Mirror thread has a scroll area on screen').toBeTruthy();
  await pageA.mouse.move(areaBox!.x + areaBox!.width / 2, areaBox!.y + areaBox!.height / 2);
  await pageA.mouse.wheel(0, -600);
  await expect.poll(top, { message: 'the Mirror thread scrolls up under the wheel', timeout: 5_000 }).toBeLessThan(settled);
  const [i2, p2] = await Promise.all([input.boundingBox(), panelA.boundingBox()]);
  expect(i2 && p2 && Math.round(p2.y + p2.height - (i2.y + i2.height)), 'the input stays at the bottom with a long thread').toBeLessThanOrEqual(4);
  expect(i2 && p2 && Math.round(p2.y + p2.height - (i2.y + i2.height))).toBeGreaterThanOrEqual(0);
  await scroller.evaluate((area) => area.querySelector('[data-testid="e2e-spacer"]')?.remove());
  await pageA.getByTestId('call-chat').click();
  await expect(panelA).toHaveCount(0);
});

// Added (founder, 2026-11-27): one person starts transcribing for everyone, as in Google Meet. B joins with no tap, B's bar
// names A, and A stopping stops B too. The live read polls every 15 s, so each side has up to two polls to follow.
test('A starts transcribing in the call: B joins on its own, B\'s bar names A, and A stopping stops B; then the other way round', async () => {
  test.setTimeout(330_000);   // two transcripts, each with up to two polls per side, plus the 20 s Join watch after Stop
  await openScreen(pageA);
  await openScreen(pageB);
  await pageA.getByTestId('call-transcribe').click();
  const statusB = pageB.getByTestId('room-capture-bar-status');
  await expect(statusB).toHaveText(`${A.name} is transcribing`, { timeout: 45_000 });
  await expect(pageA.getByTestId('room-capture-bar-status')).toHaveText('Transcribing');
  // Screen readers hear the starter's name too (review round 115, GLM 7).
  await expect(pageB.getByTestId('room-capture-bar')).toHaveAttribute('aria-label', `Room transcription: ${A.name} is transcribing`);
  // During the call the bar does not repeat the chat's name ("Transcribing into ...").
  await expect(pageB.getByTestId('capture-chat-hint')).toHaveCount(0);
  await pageB.screenshot({ path: `${SHOTS}/auto-joined-b.png` });
  // Added (review round 117, visual QA at three widths): the starter's name over the call at phone widths, with no
  // horizontal overflow; below 360 px the word becomes the bar's dot, as on every other bar.
  // 360 added (round 119, Opus 3): the commonest Android width, and the narrowest that still shows the words.
  for (const width of [375, 360, 320]) {
    await pageB.setViewportSize({ width, height: 740 });
    await expect.poll(() => pageB.evaluate(() => window.innerWidth)).toBe(width);
    const size = await pageB.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
    expect(size.scroll, `B's page scrollWidth at ${width}`).toBeLessThanOrEqual(size.inner);
    // Added (round 124 visual QA): with a name the row squeezed the controls to about 38 px; each stays a 40 px target.
    for (const id of ['room-capture-bar-end', 'room-capture-bar-open']) {
      const box = await pageB.getByTestId(id).first().boundingBox();
      expect(Math.round(box!.width), `${id} width at ${width} px`).toBeGreaterThanOrEqual(40);
      expect(Math.round(box!.height), `${id} height at ${width} px`).toBeGreaterThanOrEqual(40);
    }
    // Added (round 119 visual QA): at 375 px the name had no width left, so the bar read only "is transcribing". The name
    // must show at least its first letters, and both lines must stay inside the bar.
    if (width >= 360) {
      const parts = statusB.getByTestId('live-session-text').locator('span');
      const [nameBox, lineBox, barBox] = [await parts.nth(0).boundingBox(), await parts.nth(1).boundingBox(), await pageB.getByTestId('room-capture-bar').boundingBox()];
      expect(nameBox!.width, `the starter's name shows at ${width} px`).toBeGreaterThan(40);
      expect(lineBox!.width, `"is transcribing" shows at ${width} px`).toBeGreaterThan(40);
      // Added (round 119, Opus 3): stacked, both spans are as wide as the column, so the widths alone prove little; the
      // status must also stay on one line rather than wrap.
      const lines = await parts.nth(1).evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      });
      expect(lines, `"is transcribing" on one line at ${width} px`).toBe(1);
      expect(lineBox!.y + lineBox!.height, 'both lines inside the bar').toBeLessThanOrEqual(barBox!.y + barBox!.height);
      // Added (round 119, Codex 8): the name above the status, and both inside the bar from side to side.
      expect(nameBox!.y + nameBox!.height, 'the name sits above "is transcribing"').toBeLessThanOrEqual(lineBox!.y + 1);
      // Added (round 120, Codex 7): the left edge too, and "is transcribing" never clipped (one line can still be cut off).
      for (const box of [nameBox!, lineBox!]) {
        expect(box.x + box.width, 'inside the bar').toBeLessThanOrEqual(barBox!.x + barBox!.width);
        expect(box.x, 'inside the bar on the left').toBeGreaterThanOrEqual(barBox!.x);
      }
      const clipped = await parts.nth(1).evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(clipped, `"is transcribing" not cut off at ${width} px`).toBe(false);
    } else {
      // Below 360 px the status is the bar's dot, as on every bar (round 119, Codex 8: this branch had no assertion).
      await expect(pageB.getByTestId('room-capture-bar-dot')).toBeVisible();
    }
    await pageB.screenshot({ path: `${SHOTS}/auto-joined-b-${width}.png` });
  }
  await pageB.setViewportSize({ width: 1280, height: 720 });
  // Added (founder, 2026-11-28, "one combined bar"): minimised, the call's green strip stands for both. It says who is
  // transcribing, and no transcription bar stacks with it. Return brings the banner with Clarify, Pause and Stop back.
  await screen(pageB).getByTestId('call-minimise').click();
  await expect(pageB.getByTestId('call-bar')).toBeVisible();
  await expect(pageB.getByTestId('call-bar-live')).toContainText(`${A.name} is transcribing`, { timeout: 45_000 });
  await expect(pageB.getByTestId('room-capture-bar')).toHaveCount(0);
  await pageB.screenshot({ path: `${SHOTS}/one-bar-minimised-b.png` });
  await pageB.getByTestId('call-bar-return').click();
  await expect(screen(pageB).getByTestId('room-capture-bar')).toBeVisible();
  // The starter's side too (review: GLM 6): A, who is transcribing, gets the one bar as well.
  await screen(pageA).getByTestId('call-minimise').click();
  await expect(pageA.getByTestId('call-bar-live')).toContainText(`${A.name} is transcribing`, { timeout: 45_000 });
  await expect(pageA.getByTestId('room-capture-bar')).toHaveCount(0);
  await pageA.getByTestId('call-bar-return').click();
  await expect(screen(pageA).getByTestId('room-capture-bar')).toBeVisible();
  // Added (founder UAT 2026-11-30): after A's Stop, B never sees "A is transcribing · Join" for the transcript that just
  // ended. Every Join line or button that appears on B's page from here on is recorded.
  // Review (GLM 1-4, Gemini 1): each added node is read from the mutation record itself, so an offer added and removed
  // between two callbacks still counts; attribute changes too; whole word only ("joined" is not an offer); and the page is
  // read once when the watch starts.
  await pageB.evaluate(() => {
    const w = window as unknown as { __joinSeen: string[]; __joinWatch: MutationObserver };
    w.__joinSeen = [];
    const SEL = '[data-testid="call-live-session"], [data-testid="chat-live-session"], [data-testid="call-bar-live"]';
    const note = (el: Element) => {
      const t = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`.trim();
      if (/\bjoin\b/i.test(t)) w.__joinSeen.push(`${el.getAttribute('data-testid')}: ${t}`);
    };
    const scan = (root: ParentNode) => {
      if (root instanceof Element && root.matches(SEL)) note(root);
      root.querySelectorAll?.(SEL).forEach(note);
    };
    scan(document);
    w.__joinWatch = new MutationObserver((records) => {
      for (const r of records) {
        r.addedNodes.forEach((n) => { if (n instanceof Element) scan(n); });
        const el = r.target instanceof Element ? r.target : r.target.parentElement;
        const owner = el?.closest(SEL);
        if (owner) note(owner);
      }
    });
    w.__joinWatch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await pageA.getByTestId('room-capture-bar-end').first().click();
  await expect(pageA.getByTestId('room-capture-bar')).toHaveCount(0, { timeout: 30_000 });
  await expect(pageB.getByTestId('room-capture-bar')).toHaveCount(0, { timeout: 45_000 });
  await pageB.waitForTimeout(20_000);   // past B's next read, so a stale offer would have shown
  const joinSeen = await pageB.evaluate(() => {
    const w = window as unknown as { __joinSeen: string[]; __joinWatch: MutationObserver };
    w.__joinWatch.disconnect();
    return [...new Set(w.__joinSeen)];
  });
  expect(joinSeen, 'B was offered Join for the transcript A just stopped').toEqual([]);
  // Added (review round 118, Codex 6): the other way round, so a stop by the person who JOINED stops the starter too. B
  // starts a new transcript (the first ended when both stopped), A joins on its own and is told B started it, and A stopping
  // stops B. One more room per run (Cost Budget).
  await openScreen(pageB);
  await pageB.getByTestId('call-transcribe').click();
  await expect(pageA.getByTestId('room-capture-bar-status')).toHaveText(`${B.name} is transcribing`, { timeout: 45_000 });
  await expect(pageB.getByTestId('room-capture-bar-status')).toHaveText('Transcribing');
  await pageA.getByTestId('room-capture-bar-end').first().click();
  await expect(pageA.getByTestId('room-capture-bar')).toHaveCount(0, { timeout: 30_000 });
  await expect(pageB.getByTestId('room-capture-bar')).toHaveCount(0, { timeout: 45_000 });
});

// Changed from "A leaves from the panel: B drops to one tile" (D23): End call in a direct call ends it for BOTH people, and
// each chat gets a call line.
test('A presses End call: both leave the call and a call line appears in the chat on both sides', async () => {
  // Changed (round 40, Codex 3): its own waits add up past the file's 180 s (leave checks 120 s, then 60 s a side for the
  // chat), so a slow but working hang-up fails on the check that was slow, not on the test's limit.
  test.setTimeout(300_000);
  await openScreen(pageA);
  // Founder, 2026-11-26 (replaces D23's silent close): the person left behind is told in words, not only by the tone. The
  // notice is a 3-second toast, so it is watched from the moment of hang-up, not after both leave checks (round 36, Codex 3),
  // and awaited together with them, so a missing notice fails this test, not the worker (round 37, Codex 2). Both are let
  // finish before the test fails, so the leave checks never run on into the file's cleanup (round 38, Codex 2).
  // Changed (round 39, Codex 2 and Gemini 3): End has its own time limit and both sides are checked at once, so a stuck
  // side cannot run the test out of time; a failed hang-up is reported before the notice it would have caused to be missing.
  const firstFailure = (results: PromiseSettledResult<unknown>[]) => {
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  };
  // Round 40 (Codex 2): watched from before End, so it allows End's 15 s and then 15 s for the notice to arrive.
  // Changed (round 87, Codex 3): read from B's toast, not anywhere on the page (the closed ring uses the same words).
  const endedToast = (p: Page) => p.locator('[data-sonner-toast]').getByText(INCOMING_COPY.ended);
  // Round 90 (Codex 1): B's notice must be one Sonner shows, not one kept hidden (`data-visible="false"`) or on its way
  // out (`data-removed="true"`), which Playwright still counts as visible. A's watch stays on any toast with the words:
  // A being sent one at all is the failure, shown or not. Round 91 (Codex 2): it must also be mounted (`data-mounted`, the
  // state Sonner gives opacity 1), and is checked to be painted, since Playwright counts a transparent toast as visible.
  const shownEndedToast = (p: Page) =>
    p.locator('[data-sonner-toast][data-mounted="true"][data-visible="true"]:not([data-removed="true"])', {
      hasText: INCOMING_COPY.ended,
    });
  // Changed (round 88, Codex 1 and Gemini 1): A's side is watched from before End until both have left, so a toast that
  // shows on A late, or shows and goes before a single look, is still caught. Round 89 (Gemini 1, Codex 2): it also looks
  // once at the start and on attribute changes, and is stopped once read. Round 91 (Codex 3): it also reads what each
  // change added, so a toast added and removed before the watch runs is still caught. Round 92 (Gemini 1 and 2, Codex 4):
  // the notice reuses one toast id (`END_TOAST`), so text added to, changed in or removed from an existing toast in one
  // step counts too: an added node's own text, a changed text node, and the text it held before. Round 93 (Gemini 2): and
  // a node an update took out of a toast, which holds the text once detached.
  await pageA.evaluate((text) => {
    const w = window as unknown as { __endedToastSeen?: boolean; __endedToastWatch?: MutationObserver };
    w.__endedToastSeen = false;
    const has = (s: string | null | undefined) => !!s?.includes(text);
    const isEnded = (t: Element | null | undefined) => has(t?.textContent);
    const holds = (n: Node) =>
      n instanceof Element &&
      (isEnded(n.closest('[data-sonner-toast]')) || [...n.querySelectorAll('[data-sonner-toast]')].some(isEnded));
    const inToast = (r: MutationRecord) =>
      !!(r.target instanceof Element ? r.target : r.target.parentElement)?.closest('[data-sonner-toast]');
    const told = (r: MutationRecord) =>
      holds(r.target) ||
      [...r.addedNodes].some(holds) ||
      (inToast(r) &&
        ([...r.addedNodes, ...r.removedNodes].some((n) => has(n.textContent)) || has(r.target.textContent) || has(r.oldValue)));
    const look = (records: MutationRecord[] = []) => {
      if ([...document.querySelectorAll('[data-sonner-toast]')].some(isEnded) || records.some(told)) w.__endedToastSeen = true;
    };
    look();
    w.__endedToastWatch = new MutationObserver(look);
    w.__endedToastWatch.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      characterDataOldValue: true,
      attributes: true,
    });
  }, INCOMING_COPY.ended);
  // Round 90 (Gemini 1, Codex 2): A's watch is stopped and read whatever happens, so a failed check never leaves it
  // running; a read that fails on the passing path leaves `aTold` unset, which fails the check below.
  let aTold: boolean | undefined;
  try {
    // Round 89 (Codex 1): B has no such notice before End, so the one awaited below is this hang-up's.
    await expect(endedToast(pageB), 'B has no ended notice before End').toHaveCount(0, { timeout: 10_000 });
    // Changed (round 94, Gemini 2, Codex 2): painted and visible are read together, in one look at B's page, retried
    // through Sonner's fade-in; two separate reads could straddle the notice's 3 s going and fail a correct notice.
    const told = expect
      .poll(
        () =>
          shownEndedToast(pageB).evaluateAll((els) =>
            els.some((el) => {
              const css = getComputedStyle(el);
              const box = el.getBoundingClientRect();
              // Round 95 (Codex 3): and inside the window, so a notice placed off screen does not pass. Changed (round 96,
              // Gemini 3, Codex 3): wholly inside, so a notice with only a strip on screen does not pass either.
              const onScreen = box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth;
              return css.opacity === '1' && css.visibility !== 'hidden' && box.width > 0 && box.height > 0 && onScreen;
            }),
          ),
        { message: 'B is told the call has ended, on a painted notice', timeout: 30_000 },
      )
      .toBe(true);
    const left = (async () => {
      await pageA.getByTestId('chat-call-leave').click({ timeout: 15_000 });
      firstFailure(await Promise.allSettled([expectLeftCall(pageA, 'A leaves'), expectLeftCall(pageB, 'B is taken out of the call')]));
    })();
    firstFailure(await Promise.allSettled([left, told]));
  } finally {
    aTold = await pageA
      .evaluate(() => {
        const w = window as unknown as { __endedToastSeen?: boolean; __endedToastWatch?: MutationObserver };
        w.__endedToastWatch?.disconnect();
        return w.__endedToastSeen;
      })
      .catch(() => undefined);
  }
  expect(aTold, 'A, who hung up, is not told the call has ended').toBe(false);
  for (const p of [pageA, pageB]) {
    await inApp(p, `/chats/c/${conv}`);
    await expect(p.getByTestId('composer')).toBeVisible({ timeout: 30_000 });
    await expect(callLines(p).first(), 'a call line in the chat').toBeVisible({ timeout: 30_000 });
  }
  // Round 30 (Gemini 3): leaving is checked for console errors too, not only the tests before it.
  expect(unexpectedErrors()).toEqual([]);
});

// New (D22-D23): the callee declines. The caller sees "Call declined" with Call again and Close; the call line is added.
// The screen stays on the outcome until Close (D23: outcomes wait for the caller), so Close is pressed here.
test('B declines: A sees Call declined, closes it, and a call line is added', async () => {
  const before = await callLines(pageA).count();
  await expect(control(pageA)).toBeVisible({ timeout: 30_000 });
  await control(pageA).click();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'ringing', { timeout: 30_000 });
  await expect(pageB.getByTestId('incoming-call')).toBeVisible({ timeout: RING_WAIT });
  await pageB.getByTestId('incoming-decline').click();
  await expect(pageB.getByTestId('incoming-call')).toHaveCount(0, { timeout: 15_000 });
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'outcome', { timeout: 30_000 });
  await expect(statusOf(pageA)).toHaveText(CALL_SCREEN_COPY.declined);
  await expect(pageA.getByTestId('call-again')).toBeVisible();
  await pageA.getByTestId('call-close').click();
  await expect(screen(pageA)).toHaveCount(0, { timeout: 15_000 });
  await expect(bar(pageA)).toHaveCount(0);
  await expect.poll(() => callLines(pageA).count(), { timeout: 30_000 }).toBeGreaterThan(before);
  expect(unexpectedErrors()).toEqual([]);
});

// Changed from "iPhone and iPad-as-desktop show no Call control" (D13): still true for the header (CallControl hides on
// iOS, and isIOSDevice() treats a touch Mac user agent as iPad), but a ring now reaches an iPhone as a notice with no
// Accept. B is the person on the iPhone; A rings and then cancels.
test('iPhone: B sees the incoming notice with no Accept; iPhone and iPad-as-desktop have no Call buttons; A cancels', async () => {
  const { defaultBrowserType: _unused, ...iphone } = devices['iPhone 13'];
  void _unused;
  const phoneCtx = await browserRef.newContext({ ...iphone });
  contexts.push(phoneCtx);
  const phone = await phoneCtx.newPage();
  watch(phone);
  await setTestSession(phone, B.email);
  await phone.goto(`/chats/c/${conv}`);
  await expect(phone.getByTestId('composer')).toBeVisible({ timeout: 30_000 });
  expect(await phone.evaluate(() => /iPhone/.test(navigator.userAgent))).toBe(true);
  // Give the offered read time to answer; a desktop would have shown the control by now.
  await phone.waitForTimeout(3_000);
  await expect(control(phone)).toHaveCount(0);
  await expect(videoControl(phone)).toHaveCount(0);

  const padCtx = await browserRef.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    viewport: { width: 1024, height: 768 },
  });
  contexts.push(padCtx);
  await padCtx.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5, configurable: true });
  });
  const pad = await padCtx.newPage();
  watch(pad);
  await setTestSession(pad, A.email);
  await pad.goto(`/chats/c/${conv}`);
  await expect(pad.getByTestId('composer')).toBeVisible({ timeout: 30_000 });
  expect(await pad.evaluate(() => ({ mac: /Macintosh/.test(navigator.userAgent), touch: navigator.maxTouchPoints }))).toEqual({ mac: true, touch: 5 });
  await pad.waitForTimeout(3_000);
  await expect(control(pad)).toHaveCount(0);
  await expect(videoControl(pad)).toHaveCount(0);
  // Control: the desktop context still shows both buttons.
  await expect(control(pageA)).toBeVisible();

  // A rings; B's desktop tab and B's phone both hear it. The phone shows the notice, never an Accept.
  await control(pageA).click();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'ringing', { timeout: 30_000 });
  const notice = phone.getByTestId('incoming-call-notice');
  await expect(notice).toBeVisible({ timeout: RING_WAIT });
  await expect(notice).toContainText(A.name);
  await expect(phone.getByTestId('incoming-accept')).toHaveCount(0);
  await expect(phone.getByTestId('incoming-call')).toHaveCount(0);
  await phone.screenshot({ path: `${SHOTS}/incoming-iphone.png` });

  await pageA.getByTestId('call-cancel').click();
  await expect(screen(pageA)).toHaveCount(0, { timeout: 15_000 });
  await expect(bar(pageA)).toHaveCount(0, { timeout: 15_000 });
  // B's desktop tab stops ringing (it may show the brief "call has ended" toast).
  await expect(pageB.getByTestId('incoming-call')).toHaveCount(0, { timeout: RING_WAIT });
  await notice.getByRole('button', { name: INCOMING_COPY.dismiss }).click({ timeout: 5_000 }).catch(() => undefined);
  await expect(notice).toHaveCount(0, { timeout: 15_000 });
  expect(unexpectedErrors()).toEqual([]);
});
