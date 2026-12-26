/**
 * @file p1711-chat-calls.spec.ts
 * @description P1711: calls inside a chat in real Chromium, two simulated people against the real call engine on TEST.
 * Direct chats ring like Telegram (spec D19-D24): A presses Call, B's screen shows the incoming card, Accept connects them,
 * the call screen can be minimised to the strip, End or Decline leaves a call line in the chat.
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
import { confirmStart } from './helpers/confirm-start';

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
  // P1776 D4: a one-on-one chat call plays the Listening Game, so it uses the meeting room stage: one tile per person.
  for (const p of [pageA, pageB]) {
    await expect(tiles(p)).toHaveCount(2);
    await expect(p.getByTestId('chat-call-mute')).toBeVisible();
    await expect(p.getByTestId('chat-call-leave')).toHaveAccessibleName(CALL_SCREEN_COPY.endCall); // P1920 D1: End call in a one-on-one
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
    // too, which arrives with its own code, so it is waited for first. Changed (P1857, D17): on a phone it is in More.
    const transcribe = width >= 1024 ? 'call-transcribe' : 'call-more';
    await expect(pageA.getByTestId('call-transcribe')).toHaveCount(width >= 1024 ? 1 : 0);
    const controls = ['call-minimise', 'chat-call-mute', 'chat-call-camera', 'call-chat', transcribe, 'chat-call-leave'];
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
    // New (P1920 D1, review round 1, Gemini 3 / GLM 2): the red button's caption reads End call in this one-on-one, and
    // the caption itself, not only the button, sits inside the window and is not cut off. Review round 2 (Gemini 2): the
    // caption span is the one that truncates (RoundButton: max-w-[6.5rem] truncate), so it is the one measured.
    const caption = await pageA.evaluate(() => {
      const button = document.querySelector('[data-testid="chat-call-leave"]');
      const span = button?.parentElement?.lastElementChild;
      if (!span || span === button) return null;
      const r = span.getBoundingClientRect();
      return { text: span.textContent, left: r.left, right: r.right, clipped: span.scrollWidth > span.clientWidth };
    });
    // Changed (P1918 D2, on rebase): a phone's dock has no words under its buttons, so there the button's own name is what
    // reads End call; the caption is measured where it is drawn, on a desktop.
    await expect(pageA.getByTestId('chat-call-leave'), `the red button's name at ${width}`).toHaveAccessibleName(CALL_SCREEN_COPY.endCall);
    if (width >= 1024) {
      expect(caption, `the red button's caption at ${width}`).toEqual(expect.objectContaining({ text: CALL_SCREEN_COPY.endCall, clipped: false }));
      expect(caption!.left, `caption left edge at ${width}`).toBeGreaterThanOrEqual(0);
      expect(caption!.right, `caption right edge at ${width}`).toBeLessThanOrEqual(width + 0.5);
    } else {
      expect(caption, `no word under the red button on a phone at ${width}`).toBeNull();
    }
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
// "Leave" in every answered call since P1793), found by test id; the old "Return" / "Leave" text buttons are gone.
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
    await expect(pageA.getByTestId('call-bar-end')).toHaveAttribute('aria-label', CALL_SCREEN_COPY.endCall); // P1920 D1: End call in a one-on-one
    await expect(pageA.getByTestId('call-bar-mute')).toHaveAttribute('aria-label', new RegExp(`^(${ROOM_CALL_COPY.mute}|${ROOM_CALL_COPY.unmute})$`));
    expect(fit.label, `bar label width at ${width}`).toBeGreaterThanOrEqual(120);
    // Review round 13 (Codex 9): the room keeps an 8px gap below the bar while it shows (the gap applies only then).
    const gap = await pageA.getByTestId('call-bar').first().evaluate((el) => {
      const wrap = el.closest('[class*="has-"]');
      return wrap ? getComputedStyle(wrap).marginBottom : 'no wrapper';
    });
    expect(gap, `gap below the bar at ${width}`).toBe('8px');
    // P1863: the bar spans the content area edge to edge and starts at its top, not at the width of the text column.
    const span = await pageA.getByTestId('call-bar').first().evaluate((el) => {
      const b = el.getBoundingClientRect();
      const m = el.closest('main')!.getBoundingClientRect();
      return { left: Math.round(b.left - m.left), right: Math.round(m.right - b.right), top: Math.round(b.top - m.top), toBody: Math.round(document.body.getBoundingClientRect().right - b.right) };
    });
    expect(span, `bar edges at ${width}`).toEqual({ left: 0, right: 0, top: 0, toBody: 0 });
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
  // P1776 D4: a one-on-one chat call is the meeting room stage, so each person's video is inside their tile.
  const remoteVideo = pageB.locator('[data-testid="call-tile"] video');
  const selfVideo = pageA.locator('[data-testid="call-tile"] video');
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
  await expect(remoteVideo).toHaveCount(0);
  await expect(selfVideo).toHaveCount(0);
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
  await expect(selfVideo).toHaveCount(0, { timeout: 30_000 });
  await expect(remoteVideo).toHaveCount(0, { timeout: 30_000 });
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
  await panelA.getByRole('menuitem', { name: 'Point, story or canvas' }).click(); // P1813: Attach opens a short menu first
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

/** P1853: the labels shrink to one wave after 5 s. Opens their list and keeps it open, so Stop and the words can be pressed and read. */
async function openActivity(p: Page) {
  const toggle = p.getByTestId('call-activity-toggle');
  if ((await toggle.count()) === 0 || (await toggle.getAttribute('aria-expanded')) === 'true') return;
  await toggle.hover();                                                    // a mouse resting on it opens the list…
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();                                                    // …and a press keeps it open
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}
/** P1857 D33: what the label says to someone who joined on their own. */
const startedLine = (name: string) => `Transcribing everyone · started by ${name}`;
const pressStop = async (p: Page) => { await openActivity(p); await p.getByTestId('call-transcribe-stop').click(); };

// Added (founder, 2026-11-27): one person starts transcribing for everyone, as in Google Meet. B joins with no tap, B's bar
// names A, and A stopping stops B too. The live read polls every 15 s, so each side has up to two polls to follow.
test('A starts transcribing in the call: B joins on its own, B\'s bar names A, and A stopping stops B; then the other way round', async () => {
  test.setTimeout(330_000);   // two transcripts, each with up to two polls per side, plus the 20 s Join watch after Stop
  await openScreen(pageA);
  await openScreen(pageB);
  await pageA.getByTestId('call-transcribe').click();
  await confirmStart(pageA); // P1857 D128: whoever starts it is asked first
  // Changed (P1783, founder 2026-12-04): a one-on-one call carries the meeting pill, not the blue bar; the pill names the
  // starter as the bar did, and sits inside a status region, so a screen reader hears it.
  const statusB = pageB.getByTestId('call-transcribe-pill-status');
  // Changed (P1857 D33): the label says it transcribes everyone and who started it, in full for a few seconds (P1853);
  // then it says "Transcribing" and the name stays in its tooltip.
  await expect(statusB).toHaveText(startedLine(A.name), { timeout: 45_000 });
  await expect(statusB).toHaveText('Transcribing', { timeout: 15_000 }); // the whole line stands about 5 s, the default wait
  await expect(statusB).toHaveAttribute('title', startedLine(A.name));
  await expect(pageA.getByTestId('call-transcribe-pill-status')).toHaveText('Transcribing');
  await expect(pageB.getByTestId('call-transcribe-pill')).toHaveAttribute('role', 'status');
  await expect(screen(pageB).getByTestId('room-capture-bar')).toHaveCount(0);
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
    await openActivity(pageB);
    // Added (round 124 visual QA): with a name the row squeezed the controls to about 38 px; each stays a 40 px target.
    for (const id of ['call-transcribe-stop', 'call-transcribe-open-room']) {
      const box = await pageB.getByTestId(id).first().boundingBox();
      expect(Math.round(box!.width), `${id} width at ${width} px`).toBeGreaterThanOrEqual(40);
      expect(Math.round(box!.height), `${id} height at ${width} px`).toBeGreaterThanOrEqual(40);
    }
    // Changed (P1853, P1857 D33): in the open list the row says "Transcribing" whole, and who started it is in its tooltip.
    await expect(statusB).toHaveText('Transcribing');
    await expect(statusB).toHaveAttribute('title', startedLine(A.name));
    const [pill, words] = [(await pageB.getByTestId('call-transcribe-pill').boundingBox())!, (await statusB.boundingBox())!];
    expect(words.x, 'inside the pill on the left').toBeGreaterThanOrEqual(pill.x);
    expect(words.x + words.width, 'inside the pill').toBeLessThanOrEqual(pill.x + pill.width);
    expect(await statusB.evaluate((el) => el.scrollWidth > el.clientWidth + 1), `"Transcribing" not cut off at ${width} px`).toBe(false);
    await pageB.screenshot({ path: `${SHOTS}/auto-joined-b-${width}.png` });
  }
  await pageB.setViewportSize({ width: 1280, height: 720 });
  // Added (founder, 2026-11-28, "one combined bar"): minimised, the call's strip stands for both. It says who is
  // transcribing, and no transcription bar stacks with it. Return brings the banner with Clarify, Pause and Stop back.
  await screen(pageB).getByTestId('call-minimise').click();
  await expect(pageB.getByTestId('call-bar')).toBeVisible();
  // Changed (P1863, founder): one bar, which says "Transcribing" after the timer; no line under it.
  await expect(pageB.getByTestId('call-bar-live')).toContainText('Transcribing', { timeout: 45_000 });
  await expect(pageB.getByTestId('room-capture-bar')).toHaveCount(0);
  await pageB.screenshot({ path: `${SHOTS}/one-bar-minimised-b.png` });
  await pageB.getByTestId('call-bar-return').click();
  await expect(screen(pageB).getByTestId('call-activity')).toBeVisible();
  // The starter's side too (review: GLM 6): A, who is transcribing, gets the one bar as well.
  await screen(pageA).getByTestId('call-minimise').click();
  await expect(pageA.getByTestId('call-bar-live')).toContainText('Transcribing', { timeout: 45_000 });
  await expect(pageA.getByTestId('room-capture-bar')).toHaveCount(0);
  await pageA.getByTestId('call-bar-return').click();
  await expect(screen(pageA).getByTestId('call-activity')).toBeVisible();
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
  // P1783: B is still in it, so Stop asks first; Stop in the question ends it for both.
  await pressStop(pageA);
  await pageA.getByTestId('stop-confirm-stop').click();
  await expect(pageA.getByTestId('call-transcribe-pill')).toHaveCount(0, { timeout: 30_000 });
  await expect(pageB.getByTestId('call-transcribe-pill')).toHaveCount(0, { timeout: 45_000 });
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
  await confirmStart(pageB);
  await expect(pageA.getByTestId('call-transcribe-pill-status')).toHaveText(startedLine(B.name), { timeout: 45_000 });
  await expect(pageB.getByTestId('call-transcribe-pill-status')).toHaveText('Transcribing');
  // P1783: Cancel leaves it running for both; then Stop in the question ends it for both.
  await pressStop(pageA);
  await pageA.getByTestId('stop-confirm-cancel').click();
  await expect(pageA.getByTestId('stop-confirm-dialog')).toHaveCount(0);
  await expect(pageB.getByTestId('call-transcribe-pill-status')).toHaveText('Transcribing');
  await pressStop(pageA);
  await pageA.getByTestId('stop-confirm-stop').click();
  await expect(pageA.getByTestId('call-transcribe-pill')).toHaveCount(0, { timeout: 30_000 });
  await expect(pageB.getByTestId('call-transcribe-pill')).toHaveCount(0, { timeout: 45_000 });
});

// P1863 (founder: "why two banners?"): the transcription bar stays away from the transcript's first second to its last while
// the call is minimised, through a mute and the hang-up. Every change to the page is watched, so a flash counts.
test('P1863: minimised while transcribing, only the call bar ever shows, hang-up included', async () => {
  test.setTimeout(300_000);
  await openScreen(pageA);
  await openScreen(pageB);
  await pageA.evaluate(() => {
    const w = window as unknown as { __barSeen: string[]; __barWatch: MutationObserver };
    w.__barSeen = [];
    const look = () => document.querySelectorAll('[data-testid="room-capture-bar"]').forEach((b) => {
      if (!b.closest('[data-testid="call-screen"]') && b.getBoundingClientRect().height > 0) w.__barSeen.push(b.textContent ?? '');
    });
    w.__barWatch = new MutationObserver(look);
    w.__barWatch.observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await pageA.getByTestId('call-transcribe').click();
  await confirmStart(pageA); // P1857 D128: whoever starts it is asked first
  await screen(pageA).getByTestId('call-minimise').click();
  await expect(pageA.getByTestId('call-bar-live')).toHaveText(' · Transcribing', { timeout: 45_000 });
  await expect(pageA.getByTestId('live-session-text')).toHaveCount(0);
  await expect(pageB.getByTestId('call-transcribe-pill')).toBeVisible({ timeout: 45_000 });
  await pageA.getByTestId('call-bar-mute').click();
  await pageA.waitForTimeout(2_000);   // long enough for the capture to pause and draw what it would
  await pageA.getByTestId('call-bar-mute').click();
  await expect(pageA.getByTestId('call-bar-live')).toBeVisible({ timeout: 15_000 });
  await watchEndOnB(); // P1920 (review round 3, Codex 2): B's end is timed from the press, from the bar too
  const pressedAt = await pressTimed('call-bar-end');
  await expect(pageA.getByTestId('call-bar')).toHaveCount(0, { timeout: 30_000 });
  await pageA.waitForTimeout(8_000);   // past the last words being saved
  const seen = await pageA.evaluate(() => {
    const w = window as unknown as { __barSeen: string[]; __barWatch: MutationObserver };
    w.__barWatch.disconnect();
    return [...new Set(w.__barSeen)];
  });
  expect(seen, 'the transcription bar showed beside the call bar or after hanging up').toEqual([]);
  // P1920: End call on the bar ended the call for both: B reads the end, the transcript stopped with the call, and no call
  // is running. (Before, B stopped the transcript by hand in the call A had only left.)
  await expectEndOnB(pressedAt, 'End call on the call bar');
  await expectLeftCall(pageB, 'B, after A ended the call from the bar');
  // Review round 1 (GLM 3), changed in round 3 (Codex 3): the transcript stops with the call (P1711 D23), with nobody
  // pressing Stop. Read from the server, since the pill goes with B's call screen whatever the transcript does.
  await expectNoLiveTranscript();
  await expectNoRunningCall();
  // A goes back in from the chat: a new Call that rings B, who accepts, to give the next test two people in a call.
  await pageA.goto(`/chats/c/${conv}`);
  await callAgainFromChat('after the one-bar test');
});

// P1920 (after P1793, whose Leave kept a one-on-one going): the red button ends it for both again, as P1711 D23's End call.
// A lost connection still lets go (the tests below), and Rejoin brings that person back into the same call.
const stayerLine = (p: Page) => p.getByTestId('call-screen-message');
async function expectBothInCall(label: string) {
  for (const p of [pageA, pageB]) {
    await openScreen(p);
    await expect(screen(p), `${label}: in the call`).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
    await expect(tiles(p), `${label}: one tile per person`).toHaveCount(2, { timeout: 60_000 });
    await expect(statusOf(p)).toHaveText(TIMER, { timeout: 30_000 });
    // P1882: and the other person's sound arrives (the call attaches it to an element of its own; a track nobody sends to any
    // more is ended or muted, so a leftover does not count). Leaving 0.26 s after joining handed the stayer sound from someone
    // already gone, which the call library reports as an error.
    await expect.poll(() => p.evaluate(() => [...document.querySelectorAll<HTMLAudioElement>('body > audio')]
      .flatMap((el) => (el.srcObject instanceof MediaStream ? el.srcObject.getAudioTracks() : [])).filter((t) => t.readyState === 'live' && !t.muted).length),
    { message: `${label}: the other person's sound arrives`, timeout: 30_000 }).toBe(1);
  }
}

/** The chat has no call running (the last call's row is ended), read from the database as p1847 does. */
/** P1920: watches B's page from before A's press. A MutationObserver sees every change (review round 1, GLM 1: sampling
 *  every 100 ms could miss a flash) and records when B first reads that A left and when B first reads the end. The end
 *  is the watch's control: it proves the watch sees the text B does read. */
async function watchEndOnB() {
  // Review rounds 4 and 5 (Codex): an end notice left on screen by an earlier call must not count, and the notice keeps
  // one id, so a new end could replace it without the text ever going away. Wait for it to go before watching.
  await expect(pageB.getByText(INCOMING_COPY.ended)).toHaveCount(0, { timeout: 15_000 });
  await pageB.evaluate(([left, ended]) => {
    const w = window as unknown as { __p1920: { left: number | null; ended: number | null }; __p1920Watch?: MutationObserver };
    w.__p1920Watch?.disconnect();
    w.__p1920 = { left: null, ended: null };
    const look = () => {
      const text = document.body.innerText;
      if (w.__p1920.left === null && text.includes(left)) w.__p1920.left = Date.now();
      if (w.__p1920.ended === null && text.includes(ended)) w.__p1920.ended = Date.now();
    };
    w.__p1920Watch = new MutationObserver(look);
    w.__p1920Watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    look();
  }, [CALL_SCREEN_COPY.otherLeft(A.name), INCOMING_COPY.ended] as const);
}
/** P1920: B read the end within 10 seconds of the press (review round 3, Codex 2: the AC's bound, not the poll's), and
 *  never read that A left. Both pages run on this machine, so their clocks are the same clock. */
async function expectEndOnB(pressedAt: number, label: string) {
  const read = () => pageB.evaluate(() => (window as unknown as { __p1920: { left: number | null; ended: number | null } }).__p1920);
  await expect.poll(async () => (await read()).ended !== null, { message: `${label}: B read "${INCOMING_COPY.ended}"`, timeout: 15_000 }).toBe(true);
  const seen = await read();
  await pageB.evaluate(() => (window as unknown as { __p1920Watch: MutationObserver }).__p1920Watch.disconnect());
  const took = seen.ended! - pressedAt;
  // Recorded for the spec's known limitation: how long the end took to reach B (the left line is held 5 s).
  test.info().annotations.push({ type: 'p1920-end-ms', description: `${label}: ${took} ms` });
  expect(took, `${label}: B read the end after the press`).toBeGreaterThanOrEqual(0);
  expect(took, `${label}: B read the end within 10 seconds of the press`).toBeLessThanOrEqual(10_000);
  expect(seen.left, `${label}: B never reads that A left`).toBeNull();
}
/** P1920 (review round 4, Gemini 3, Codex 3): presses A's button and returns when the press landed, read inside A's page
 *  (a capture listener), so Playwright's wait for the button to be ready is not counted as the end's delay. The listener
 *  is on the document, filtered by the button's test id (review round 5, Gemini 2, Codex 3: React may replace the button
 *  between the listener and the click). */
async function pressTimed(testId: string): Promise<number> {
  await pageA.evaluate((id) => {
    const w = window as unknown as { __p1920PressedAt: number | null; __p1920Press?: (e: Event) => void };
    if (w.__p1920Press) document.removeEventListener('click', w.__p1920Press, true);
    w.__p1920PressedAt = null;
    w.__p1920Press = (e: Event) => {
      if (w.__p1920PressedAt === null && (e.target as Element | null)?.closest?.(`[data-testid="${id}"]`)) w.__p1920PressedAt = Date.now();
    };
    document.addEventListener('click', w.__p1920Press, true);
  }, testId);
  await pageA.getByTestId(testId).click({ timeout: 15_000 });
  const at = await pageA.evaluate(() => {
    const w = window as unknown as { __p1920PressedAt: number | null; __p1920Press?: (e: Event) => void };
    if (w.__p1920Press) document.removeEventListener('click', w.__p1920Press, true);
    delete w.__p1920Press;
    return w.__p1920PressedAt;
  });
  expect(at, `the press on ${testId} reached the page`).not.toBeNull();
  return at!;
}
/** P1920 (review round 3, Codex 3): no transcript is still capturing in this chat (the server's own view: a room not
 *  ended with a member still capturing, as get_chat_live_transcription reads it). */
async function expectNoLiveTranscript() {
  await expect.poll(async () => {
    const { data: rooms } = await supabaseAdmin.from('transcribe_rooms').select('id').eq('conversation_id', conv).is('ended_at', null);
    if (!rooms) return -1;
    if (rooms.length === 0) return 0;
    const { data: members } = await supabaseAdmin.from('transcribe_room_members').select('id')
      .in('room_id', rooms.map((r) => r.id)).is('capture_ended_at', null);
    return members?.length ?? -1;
  }, { message: 'no transcript is still capturing in the chat', timeout: 45_000 }).toBe(0);
}
async function expectNoRunningCall() {
  await expect.poll(async () => {
    const { data } = await supabaseAdmin.from('chat_calls').select('id').eq('conversation_id', conv).is('ended_at', null);
    return data?.length ?? -1;
  }, { message: 'no call is running in the chat', timeout: 30_000 }).toBe(0);
}

/** A presses Call in the chat: it rings B (B's incoming card shows, so nothing was left running to join), B accepts. */
async function callAgainFromChat(label: string) {
  await expect(control(pageA)).toBeVisible({ timeout: 30_000 });
  await control(pageA).click();
  await expect(pageB.getByTestId('incoming-call'), `${label}: a new Call rings B`).toBeVisible({ timeout: RING_WAIT });
  await pageB.getByTestId('incoming-accept').click();
  await expectBothInCall(label);
}

test('P1920: A presses End call: the call ends for both, A gets no leave screen or Rejoin, B never reads that A left; a new Call rings B', async () => {
  test.setTimeout(300_000);
  await openScreen(pageA);
  await openScreen(pageB);
  await expect(pageA.getByTestId('chat-call-leave')).toHaveAccessibleName(CALL_SCREEN_COPY.endCall);
  // B's page is watched from before the press until B reads the end: within 10 seconds, and never saying A left the
  // call on the way, not even for a moment (watchEndOnB).
  await watchEndOnB();
  const pressedAt = await pressTimed('chat-call-leave');
  await expectEndOnB(pressedAt, 'End call on the call screen');
  // A: the screen closes, with no leave screen and no Rejoin; B: the call is over on its side too.
  await expect(screen(pageA)).toHaveCount(0, { timeout: 30_000 });
  await expect(pageA.getByTestId('call-rejoin')).toHaveCount(0);
  await expectLeftCall(pageA, 'A, who pressed End call');
  await expectLeftCall(pageB, 'B, after A ended the call');
  await expectNoRunningCall();
  // A new Call from A's chat rings B (B's incoming card shows) rather than going straight in.
  await callAgainFromChat('after End call');
  expect(unexpectedErrors()).toEqual([]);
});

/** The floating call window as a Playwright page, for a real pointer click inside it (as in P1796's suite). */
async function floatingWindowPage(p: Page): Promise<Page> {
  const find = async () => {
    for (const x of p.context().pages()) {
      if (x === p || x.isClosed()) continue;
      if (await x.locator('[data-testid="floating-call-window"]').count().catch(() => 0)) return x;
    }
    return null;
  };
  await expect.poll(async () => (await find()) !== null, { message: 'the floating window as a page', timeout: 10_000 }).toBe(true);
  const found = await find();
  if (!found) throw new Error('p1920: the floating window is not reachable as a page');
  return found;
}
// New (P1920, founder decision 2026-12-25 on review finding fb996832): End call pressed in the floating call window ends
// the one-on-one for both, as the screen and the bar do. The window is opened with More, Pop out, as P1796's suite does.
// This page stays shown (a test browser cannot hide it with the window open); that the press sends its hang-up from a
// hidden tab too is pinned by p1920-end-call-for-both.test.tsx.
test('P1920: A presses End call in the floating window: the call ends for both; a new Call rings B', async () => {
  test.setTimeout(300_000);
  await pageA.setViewportSize({ width: 1280, height: 720 });
  await openScreen(pageA);
  await openScreen(pageB);
  await pageA.getByTestId('call-more').click({ timeout: 15_000 });
  await pageA.getByTestId('call-pop-out').click();
  const windowEnd = () => pageA.evaluate(() => {
    const w = (window as unknown as { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
    return w?.document.querySelector('[data-testid="floating-call-end"]')?.getAttribute('aria-label') ?? null;
  });
  await expect.poll(windowEnd, { message: "the window's red button", timeout: 15_000 }).toBe(CALL_SCREEN_COPY.endCall);
  // Review round 9 (Codex 4): a real pointer click on the window's own page (as P1796's share test does), so a covered
  // or offscreen button fails; the press time is taken inside the window when the click lands.
  // Review round 10 (Gemini 1, 2; Codex 3): End call closes the window, so the listener is installed from the call's
  // page on the window's document and keeps the time on the call's page; it records only the first press on End call.
  const pip = await floatingWindowPage(pageA);
  await pageA.evaluate(() => {
    const w = window as unknown as { __p1920PressedAt: number | null; documentPictureInPicture: { window: Window | null } };
    w.__p1920PressedAt = null;
    const pipWindow = w.documentPictureInPicture.window; // review round 11 (Gemini 3): fail here, not after the press
    if (!pipWindow) throw new Error('p1920: the floating window closed before the press listener was installed');
    pipWindow.document.addEventListener('click', (e) => {
      if (w.__p1920PressedAt === null && (e.target as Element | null)?.closest?.('[data-testid="floating-call-end"]')) w.__p1920PressedAt = Date.now();
    }, true);
  });
  await watchEndOnB();
  await pip.getByTestId('floating-call-end').click({ timeout: 15_000 });
  const pressedAt = await pageA.evaluate(() => (window as unknown as { __p1920PressedAt: number | null }).__p1920PressedAt);
  expect(pressedAt, 'the press in the floating window reached it').not.toBeNull();
  await expectEndOnB(pressedAt!, 'End call in the floating window');
  await expect(pageA.getByTestId('call-rejoin')).toHaveCount(0);
  await expectLeftCall(pageA, 'A, who pressed End call in the window');
  await expectLeftCall(pageB, 'B, after A ended the call from the window');
  await expectNoRunningCall();
  await callAgainFromChat('after End call in the window');
  expect(unexpectedErrors()).toEqual([]);
});

// P1793: a tab that drops without leaving (crashed here, as a closed laptop) is a dropped connection, not a hang-up. B is
// told A's connection dropped and the call waits past the old 60-second alone end; Call in A's chat joins it again.
test('P1793: A\'s tab drops: B is told A dropped and stays in the call past a minute; Call in the chat brings A back', async () => {
  test.setTimeout(360_000);
  await openScreen(pageB);
  const cdp = await pageA.context().newCDPSession(pageA);
  // The page dies with the command, so its answer may never come: wait for the crash itself, not for the reply.
  const crashed = pageA.waitForEvent('crash', { timeout: 15_000 });
  void cdp.send('Page.crash').catch(() => undefined);
  await crashed;
  const dropped = Date.now();
  const since = () => `${Math.round((Date.now() - dropped) / 1000)} s after the drop`;
  await expect(tiles(pageB)).toHaveCount(1, { timeout: 90_000 });
  await expect(stayerLine(pageB)).toContainText("connection dropped. Waiting for them to reconnect…", { timeout: 30_000 });
  console.log(`P1793 drop: B told ${since()}`);
  // The old rule ended an answered one-on-one after 60 seconds alone; the sweep runs every minute. Past 100 s it still runs.
  await pageB.waitForTimeout(Math.max(0, 100_000 - (Date.now() - dropped)));
  await expect(screen(pageB), 'B is still in the call past the old alone end').toHaveAttribute('data-mode', 'direct');
  await expect(statusOf(pageB)).toHaveText(TIMER);
  console.log(`P1793 drop: B still in the call ${since()}`);

  pageA = await openAs(browserRef, A, `/chats/c/${conv}`);
  await expect(control(pageA)).toBeVisible({ timeout: 30_000 });
  await control(pageA).click();
  await expectBothInCall('after Call in the chat');
  expect(unexpectedErrors()).toEqual([]);
});

// P1793: reloading the page while the other person is in the call only leaves it (the page close sends no hang-up then).
// A real reload, so the order the page tears down in (the engine, the tiles, pagehide) is the browser's own.
test('P1793: A reloads the page: B stays in the call and is not told it ended; Call in the chat brings A back', async () => {
  test.setTimeout(300_000);
  await openScreen(pageB);
  expect(new URL(pageA.url()).pathname, 'A is on the chat (Call is there after the reload)').toBe(`/chats/c/${conv}`);
  await pageA.reload();
  await expect(tiles(pageB)).toHaveCount(1, { timeout: 60_000 });
  await expect(stayerLine(pageB)).toBeVisible({ timeout: 30_000 });
  // A hang-up ends the call at once on the server and B hears of it within seconds; past 15 s none came.
  await pageB.waitForTimeout(15_000);
  await expect(screen(pageB), 'B is still in the call after A reloaded').toHaveAttribute('data-mode', 'direct');
  await expect(statusOf(pageB)).toHaveText(TIMER);
  await expect(pageB.locator('[data-sonner-toast]').getByText(INCOMING_COPY.ended), 'B is not told the call ended').toHaveCount(0);

  await expect(control(pageA)).toBeVisible({ timeout: 30_000 });
  await control(pageA).click();
  await expectBothInCall('after the reload');
  expect(unexpectedErrors()).toEqual([]);
});

// P1793: A's own network goes away while the call is minimised (the founder's Wi-Fi switch). Once the engine gives up, A's
// bar says the connection was lost and offers Rejoin beside OK (review round 1); B was told A dropped and stays. Back
// online, Rejoin brings A into the same call.
test('P1793: A goes offline while minimised: the bar offers Rejoin, B stays; back online, Rejoin brings A back', async () => {
  test.setTimeout(360_000);
  await openScreen(pageA);
  await screen(pageA).getByTestId('call-minimise').click();
  await expect(bar(pageA)).toBeVisible({ timeout: 15_000 });
  const before = consoleErrors.length;
  await pageA.context().setOffline(true);
  const off = Date.now();
  const since = () => `${Math.round((Date.now() - off) / 1000)} s offline`;
  await expect(tiles(pageB)).toHaveCount(1, { timeout: 120_000 });
  await expect(stayerLine(pageB)).toContainText('connection dropped. Waiting for them to reconnect…', { timeout: 30_000 });
  console.log(`P1793 offline: B told ${since()}`);
  const lost = pageA.getByTestId('call-bar-end-message');
  await expect(lost).toContainText('connection was lost', { timeout: 180_000 });
  console.log(`P1793 offline: A's bar says the connection was lost ${since()}`);
  await expect(pageA.getByTestId('call-bar-rejoin')).toBeVisible();
  await expect(screen(pageA), 'the screen stays minimised').toHaveCount(0);
  const shots = process.env.P1793_SHOTS_DIR ?? test.info().outputPath('p1793-shots');
  fs.mkdirSync(shots, { recursive: true });
  for (const [width, height] of [[1280, 800], [375, 700], [320, 700]] as const) {
    await pageA.setViewportSize({ width, height });
    await expect.poll(() => pageA.evaluate(() => window.innerWidth)).toBe(width);
    const box = await pageA.getByTestId('call-bar-rejoin').boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= width + 0.5, `Rejoin inside the window at ${width}`).toBe(true);
    await pageA.screenshot({ path: `${shots}/lost-bar-${width}.png` });
  }
  await pageA.setViewportSize({ width: 1280, height: 800 });
  await expect(screen(pageB), 'B is still in the call').toHaveAttribute('data-mode', 'direct');

  // The recording read that was due while offline fails too (P1882): the call ignores it and reads again, and prod does not
  // report it (isNetworkBlip). Taken out here, before the network is back, so the same line after that still fails.
  const offlineRead = /^\[db-error\] get_call_recording_live: \{message: TypeError: Failed to fetch,/;
  const whileOffline = consoleErrors.splice(before);
  consoleErrors.push(...whileOffline.filter((e) => !offlineRead.test(e)));
  await pageA.context().setOffline(false);
  await pageA.getByTestId('call-bar-rejoin').click({ timeout: 15_000 });
  await expectBothInCall('after Rejoin from the bar');
  await expect(stayerLine(pageB)).toHaveCount(0);
  // The browser's own lines for requests made while offline, and the call engine's unreachable-server report, are what
  // this test causes; any other error in the window still fails the run. The recording check that runs during a call
  // (P1799) is one of those requests, and it reports the same refusal in its own words.
  const offlineLine = /net::ERR_INTERNET_DISCONNECTED|^Failed to fetch \{room: .*ConnectionError: Failed to fetch|^\[db-error\] get_call_recording_live: \{message: TypeError: Failed to fetch/;
  const during = consoleErrors.splice(before);
  consoleErrors.push(...during.filter((e) => !offlineLine.test(e)));
  expect(unexpectedErrors()).toEqual([]);
});

// P1920 (was P1793's "A leaves, then B leaves last"): A's press ends the call for both, so there is no last one out; each
// chat gets a call line.
test('P1920: A presses End call: the call ends for both and a call line appears on both sides', async () => {
  test.setTimeout(300_000);
  await openScreen(pageA);
  await openScreen(pageB);
  await pageA.getByTestId('chat-call-leave').click({ timeout: 15_000 });
  await expectLeftCall(pageA, 'A presses End call');
  await expectLeftCall(pageB, 'B, after A ended the call');
  await expectNoRunningCall();
  for (const p of [pageA, pageB]) {
    await inApp(p, `/chats/c/${conv}`);
    await expect(p.getByTestId('composer')).toBeVisible({ timeout: 30_000 });
    await expect(callLines(p).first(), 'a call line in the chat').toBeVisible({ timeout: 30_000 });
  }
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
