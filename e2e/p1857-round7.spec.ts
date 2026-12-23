/**
 * @file p1857-round7.spec.ts
 * @description P1857 round 7 (founder's look, 2026-12-21): the walk of D90 to D104 in one real meeting call of three on TEST
 * (Chrome's fake cameras). The pictures are the product: a separate reviewer compares them with the rows, at 320 and 375 px for
 * the phone rows and at 1280 px for the desktop rows, a group of three included. Where a row can be checked it is asserted too.
 * D95 (a finger scrolls the choice's list) is checked on a real phone, not here. No model runs: Clarify's draft is made by the
 * real handler with a stand-in model (installClarifyWorker). Pictures go to test-results/p1857-round7-walk (git-ignored).
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round7.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { ok, purgeChatFor, signIn, RUN } from './helpers/test-chat';
import { installClarifyWorker, type WorkerControl } from './helpers/p1632-clarify-worker';
import { confirmStart } from './helpers/confirm-start';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SHOTS = process.env.P1857_SHOTS_DIR ?? 'test-results/p1857-round7-walk'; // another run empties test-results
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 375, height: 667 };
const NARROW = { width: 320, height: 640 };
const STEP = 20_000;
const FILLED = 'rgb(37, 99, 235)';
const STORY = 'A long walk along the river taught me something about planning that I did not expect to learn there at all, and it took me weeks to see it clearly; the very last word is lighthouse.';
const POINT = 'Listeners should have equal power to end a round rather than leaving control solely to the speaker, because a round that only one person can end is a lecture; the very last word is lighthouse.';
const SPOKEN = `STUB-TOPICS Remote work beats the office ${RUN} | STUB-REASON I shipped twice as much from home last year`;
const FAKE = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP, launchOptions: { args: FAKE } });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 300_000 });

let A: TestUser; // host and speaker: has a story and a point (with a position), shares both in the chat
let B: TestUser; // listener, also the one who transcribes and uses Your Mirror; has a position on the point and a story of their own
let K: TestUser; // the third person, who watches (no position on the point)
let N: TestUser; // only opens the meeting-link page on a phone (D104)
let conv = '';
let storyCardId = ''; // D98: the published story's own card in Meeting chat (the desktop walk publishes it)
let code = '';
let browserRef: Browser;
let pageA: Page;
let pageB: Page;
let pageK: Page;
let aStory = '';
let bStory = '';
let aPoint = '';
const stories: string[] = [];
const points: string[] = [];
const contexts: BrowserContext[] = [];
const crashes: string[] = [];
const worker: WorkerControl = { enabled: true, calls: [] };

const ask = (p: Page) => p.getByTestId('call-request-to-listen');
const panelOf = (p: Page) => p.getByTestId('call-chat-panel');
const sheetOf = (p: Page) => p.getByTestId('next-step');
const notice = (p: Page) => p.getByTestId('listening-request-notice');
const visible = (p: Page, id: string) => p.locator(`[data-testid="${id}"]:visible`);
/** Clarify, or AI transcribe while nobody transcribes: the one above the tray. */
/** Clarify (or AI transcribe before it), above the tray on a desktop and on the step card on a phone. */
const clarify = (p: Page) => p.locator('[data-testid="call-clarify"]:visible, [data-testid="call-transcribe"]:visible');
const chipOf = (p: Page, u: TestUser) => visible(p, `listening-partner-chip-${u.user.id}`);

type Size = { width: number; height: number };
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (l: Locator): Promise<Box> => (await l.first().boundingBox())!;
/** The box once it stands still: the same twice, 200 ms apart. */
async function restingBox(l: Locator): Promise<Box> {
  let last = JSON.stringify(await boxOf(l));
  for (let i = 0; i < 20; i += 1) {
    await l.page().waitForTimeout(200);
    const now = JSON.stringify(await boxOf(l));
    if (now === last) return JSON.parse(now) as Box;
    last = now;
  }
  throw new Error('the box never stood still');
}

async function openAs(user: TestUser, path: string, viewport: Size): Promise<Page> {
  const context = await browserRef.newContext({ viewport, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => crashes.push(e.message.slice(0, 200)));
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

async function size(p: Page, s: Size) {
  await p.setViewportSize(s);
  await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(s.width);
}

async function shot(page: Page, name: string) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** D19: at most one filled button in view, on top at its own centre. */
async function oneFilled(page: Page, when: string) {
  // D19: "call controls that show on or off do not count"; nor does a pressed choice that shows a state (a point's
  // position, aria-pressed), which is not a button asking to be pressed.
  const filled = await page.evaluate((blue) => [...document.querySelectorAll<HTMLElement>('button:not([aria-pressed="true"]):not([data-call-always-filled]), a[role="button"]')]
    .filter((b) => {
      if (b.offsetParent === null || getComputedStyle(b).backgroundColor !== blue) return false;
      const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top !== null && (top === b || b.contains(top));
    })
    .map((b) => (b.dataset.testid ?? b.innerText).slice(0, 40)), FILLED);
  expect(filled.length, `${when}: at most one filled button (D19): ${filled.join(', ')}`).toBeLessThanOrEqual(1);
}

const fits = async (p: Page, when: string) => expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${when}: nothing wider than the screen`).toBeLessThanOrEqual(0);
const isFilled = (l: Locator) => l.evaluate((e, blue) => getComputedStyle(e).backgroundColor === blue, FILLED);

async function optIn(p: Page) {
  if ((await ask(p).innerText()).includes('Review principle')) {
    await ask(p).click();
    await expect(p.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
    await p.getByTestId('principle-opt-in-yes').click();
    await expect(p.getByTestId('in-call-principle-overlay')).toHaveCount(0);
  }
  await expect(ask(p)).toHaveText('Request to listen', { timeout: STEP });
}

async function admit() {
  const popup = pageA.getByTestId('meeting-waiting-popup');
  await expect(popup).toBeVisible({ timeout: 60_000 });
  await popup.getByRole('button', { name: /Admit/ }).first().click();
  await expect(popup).toHaveCount(0, { timeout: STEP });
}

async function join(user: TestUser, viewport: Size): Promise<Page> {
  const p = await openAs(user, `/m/${code}`, viewport);
  await p.getByRole('button', { name: 'Ask to join' }).click({ timeout: 60_000 });
  await admit();
  await expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  return p;
}

/** A asks B (a group: the choice asks who first), optionally with a point or story found by `search`, then sends. */
async function askB(p: Page, pick?: { search: string; testid: string }) {
  await ask(p).click();
  await chipOf(p, B).click({ timeout: STEP });
  if (pick) {
    await visible(p, 'listening-topic-search').fill(pick.search);
    await visible(p, pick.testid).click();
  }
  await visible(p, 'listening-draft-ask').click();
  await expect(visible(p, 'listening-waiting-cancel')).toBeVisible({ timeout: STEP });
}

async function rate(page: Page, who: 'speaker' | 'listener', presses: number) {
  const card = page.locator(`[data-testid="listening-${who}-rating-card"]:visible`);
  await expect(card).toBeVisible({ timeout: STEP });
  await card.getByRole('slider').focus();
  for (let i = 0; i < presses; i += 1) await page.keyboard.press('ArrowRight');
  await card.getByRole('button', { name: 'Submit' }).click();
}

async function toTen(page: Page) {
  await visible(page, 'listening-live-sliders').getByRole('slider').focus();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowRight');
}

const tiles = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="call-tile"]')].filter((e) => e.offsetParent !== null)
  .map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; }));

/** D102: with the sheet on a phone, every picture of the pair is at least 72 px high and ends above the sheet; the point is opened and closed. */
/** `line` is null where nothing says what the round is about: at 10/10 and after it (round 11, D124). */
async function roomForPictures(p: Page, line: Locator | null, when: string, picture: string, sheetIn: Locator = sheetOf(p)) {
  const was = (await line?.getAttribute('aria-expanded')) === 'true';
  for (const s of [NARROW, PHONE]) {
    await size(p, s);
    for (const open of line ? [false, true] : [false]) {
      if (line) {
        if (((await line.getAttribute('aria-expanded')) === 'true') !== open) { await line.scrollIntoViewIfNeeded(); await line.click(); }
        await expect(line).toHaveAttribute('aria-expanded', String(open));
      } else await expect(sheetIn.getByTestId('listening-round-topic'), when).toHaveCount(0);
      await p.waitForTimeout(500);
      const all = await tiles(p);
      const sheet = await boxOf(sheetIn);
      expect(all.length, `${when}, ${s.width}, point ${open ? 'open' : 'closed'}: the pair's pictures are in view`).toBeGreaterThanOrEqual(2);
      expect(Math.min(...all.map((t) => t.h)), `${when}, ${s.width}, point ${open ? 'open' : 'closed'}: each picture is at least 72 px high (${JSON.stringify(all)})`).toBeGreaterThanOrEqual(71);
      for (const t of all.slice(0, 2)) expect(t.y + t.h, `${when}, ${s.width}: the pictures end above the sheet`).toBeLessThanOrEqual(sheet.y + 1);
      await oneFilled(p, `${when}, ${s.width}, point ${open ? 'open' : 'closed'}`);
      await shot(p, `${picture}-${open ? 'open' : 'closed'}-${s.width}`);
    }
  }
  if (line && (await line.getAttribute('aria-expanded') === 'true') !== was) await line.click();
  await size(p, PHONE);
}

test.beforeAll(async ({ browser }) => {
  if (!isTestProjectUrl(SUPABASE_URL)) throw new Error('p1857-round7: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  browserRef = browser;
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B, K, N] = await Promise.all(['Ada', 'Ben', 'Kim', 'Nia'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  const r = await ok<{ conversation_id: string; code: string }>((await signIn(A)).client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
  await ok(admin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv), 'switch on');
  await ok(admin.from('chat_call_allow').insert([A, B, K, N].map((u) => ({ user_id: u.user.id }))), 'allow');
  await ok(admin.from('plan_exempt').insert({ user_id: A.user.id }).select('user_id'), 'no plan limits');
  aStory = (await ok<{ id: string }>(admin.from('stories').insert({ author_id: A.user.id, content: STORY, visibility: 'public' }).select('id').single(), 'story A')).id;
  bStory = (await ok<{ id: string }>(admin.from('stories').insert({ author_id: B.user.id, content: 'What my first customer taught me about listening.', visibility: 'public' }).select('id').single(), 'story B')).id;
  stories.push(aStory, bStory);
  aPoint = (await ok<{ id: string }>(admin.from('points').insert({ statement: POINT, first_validator_id: A.user.id, visibility: 'public', tags: [], system_tags: ['st1'] }).select('id').single(), 'point')).id;
  points.push(aPoint);
  // A and B hold a position on the point; K does not (D90).
  await ok(admin.from('point_positions').upsert([A, B].map((u) => ({ point_id: aPoint, user_id: u.user.id, position: 'agree' })), { onConflict: 'point_id,user_id' }), 'positions');
  // The cards in the call's chat: A shares a story and the point, B shares a story ("In this chat" for A, D94).
  for (const [who, kind, id, body] of [[A, 'story', aStory, 'my story'], [A, 'point', aPoint, 'my point'], [B, 'story', bStory, 'mine too']] as const) {
    await ok(admin.from('chat_messages').insert({ conversation_id: conv, author_id: who.user.id, body, attachment_kind: kind, attachment_id: id }).select('id').single(), `card ${kind}`);
  }
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B, K, N].filter(Boolean).map((u) => u.user.id);
  const failures: string[] = [];
  const step = async (name: string, run: () => PromiseLike<unknown>) => {
    try {
      const r = (await run()) as { error?: { message: string } | null } | undefined;
      if (r?.error) failures.push(`${name}: ${r.error.message}`);
    } catch (e) { failures.push(`${name}: ${(e as Error).message}`); }
  };
  if (conv) {
    await step('end calls', () => admin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null));
    await step('calls', () => admin.from('chat_calls').delete().eq('conversation_id', conv));
    await step('rooms', () => admin.from('transcribe_rooms').delete().eq('conversation_id', conv));
  }
  if (ids.length) {
    // what Clarify published during the walk is theirs too
    const made = ((await admin.from('points').select('id').in('first_validator_id', ids)).data ?? []).map((p) => p.id as string);
    const allPoints = [...new Set([...points, ...made])];
    const madeStories = ((await admin.from('stories').select('id').in('author_id', ids)).data ?? []).map((s) => s.id as string);
    const allStories = [...new Set([...stories, ...madeStories])];
    await step('allow', () => admin.from('chat_call_allow').delete().in('user_id', ids));
    await step('spend', () => admin.from('mirror_ai_spend').delete().in('owner_id', ids));
    await step('drafts', () => admin.from('clarify_drafts').delete().in('owner_id', ids));
    await step('sessions', () => admin.from('clarity_sessions').delete().in('creator_profile_id', ids));
    if (allPoints.length) {
      await step('badges', () => admin.from('badge_points').delete().in('point_id', allPoints));
      await step('positions', () => admin.from('point_positions').delete().in('point_id', allPoints));
      await step('points', () => admin.from('points').delete().in('id', allPoints));
    }
    if (allStories.length) await step('stories', () => admin.from('stories').delete().in('id', allStories));
    await step('chats', () => purgeChatFor(ids, conv ? [conv] : []));
    await step('users', () => deleteTestUsers(ids));
  }
  if (failures.length) throw new Error(`p1857-round7 cleanup failed: ${failures.join('; ')}`);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of contexts.entries()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/failed-page-${i}.png` }).catch(() => undefined);
});

test('smoke: A, B and K are in one call with their cameras on, and all three have opted in', async () => {
  pageA = await openAs(A, `/chats/c/${conv}`, DESKTOP);
  await pageA.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await expect(pageA.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  const ready = pageA.getByTestId('meeting-ready-card').getByRole('button', { name: 'Close' });
  if (await ready.isVisible()) await ready.click();
  pageB = await join(B, DESKTOP);
  await installClarifyWorker(pageB, worker);
  pageK = await join(K, DESKTOP);
  for (const p of [pageA, pageB, pageK]) await expect(p.getByTestId('call-tile')).toHaveCount(3, { timeout: 60_000 });
  for (const p of [pageA, pageB, pageK]) await p.getByTestId('chat-call-camera').click();
  for (const p of [pageA, pageB, pageK]) await expect.poll(() => p.locator('[data-testid="call-tile"] video').evaluateAll((vs) => vs.filter((v) => (v as HTMLVideoElement).videoWidth > 0).length), { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
  for (const p of [pageA, pageB, pageK]) await optIn(p);
  expect(crashes).toEqual([]);
});

test('D101 (1280): three windows, cameras on, no round: every window shows the same even grid, each place 16:9', async () => {
  for (const p of [pageA, pageB, pageK]) {
    await size(p, DESKTOP);
    if (await panelOf(p).isVisible()) await p.getByTestId('call-chat-close').click();
  }
  await pageA.waitForTimeout(2_000);
  const seen: Array<{ cols: string | null; boxes: Array<{ w: number; h: number }> }> = [];
  for (const [name, p] of [['A', pageA], ['B', pageB], ['K', pageK]] as const) {
    const grid = p.getByTestId('call-group-grid');
    await expect(grid, `${name}: the group grid`).toBeVisible();
    const all = await tiles(p);
    expect(all.length).toBe(3);
    for (const t of all) expect(Math.abs(t.w / t.h - 16 / 9), `${name}: each place is 16:9 (${JSON.stringify(t)})`).toBeLessThan(0.12);
    expect(Math.max(...all.map((t) => t.w)) - Math.min(...all.map((t) => t.w)), `${name}: all places the same width`).toBeLessThanOrEqual(2);
    seen.push({ cols: await grid.getAttribute('data-cols'), boxes: all.map((t) => ({ w: t.w, h: t.h })) });
    await oneFilled(p, `D101 ${name}`);
    await shot(p, `10-grid-no-round-${name}-1280`);
  }
  expect(new Set(seen.map((s) => s.cols)).size, 'every window has the same number of columns').toBe(1);
  expect(Math.abs(seen[0]!.boxes[0]!.w - seen[2]!.boxes[0]!.w), 'A and K draw a place alike').toBeLessThanOrEqual(2);
  // The founder's window, the panel closed and open.
  await size(pageA, { width: 1511, height: 790 });
  await shot(pageA, '11-grid-founders-window-closed');
  await pageA.getByTestId('call-chat').click();
  await expect(panelOf(pageA)).toBeVisible();
  await shot(pageA, '11-grid-founders-window-open');
  await pageA.getByTestId('call-chat-close').click();
  await size(pageA, DESKTOP);
});

test('D90, D91 (1280): under a card the button is "Request to listen", short on the right; only the author on a story, only someone with a position on a point; no ask at the top of Meeting chat', async () => {
  for (const p of [pageA, pageB, pageK]) {
    await p.getByTestId('call-chat').click();
    await expect(panelOf(p).getByTestId('composer')).toBeVisible({ timeout: STEP });
    await expect(panelOf(p).getByTestId('attachment-story').first()).toBeVisible({ timeout: STEP });
    await expect(p.getByTestId('call-panel-ask-topic'), 'D91: no ask at the top of Meeting chat').toHaveCount(0);
    await expect(p.getByTestId('call-panel-ask-topic-item')).toHaveCount(0);
  }
  const mine = pageA.getByTestId(`story-start-listening-${aStory}`);
  await expect(mine).toHaveText('Request to listen');
  await expect(pageB.getByTestId(`story-start-listening-${aStory}`), 'not the author: no button under the story').toHaveCount(0);
  await expect(pageK.getByTestId(`story-start-listening-${aStory}`)).toHaveCount(0);
  await expect(pageB.getByTestId(`story-start-listening-${bStory}`), 'B is the author of their own story').toHaveText('Request to listen');
  await expect(pageA.getByTestId(`point-start-listening-${aPoint}`), 'A has a position').toHaveText('Request to listen');
  await expect(pageB.getByTestId(`point-start-listening-${aPoint}`), 'B has a position').toBeVisible();
  await expect(pageK.getByTestId(`point-start-listening-${aPoint}`), 'K has none').toHaveCount(0);
  // short and on the right, not the full width
  const [btn, card] = [await boxOf(mine), await boxOf(panelOf(pageA).getByTestId('attachment-story').first())];
  expect(btn.width, 'short, not the card\'s full width').toBeLessThan(card.width * 0.7);
  expect(btn.x + btn.width, 'on the right of the card').toBeGreaterThan(card.x + card.width - 40);
  for (const [name, p] of [['A', pageA], ['B', pageB], ['K', pageK]] as const) {
    await oneFilled(p, `D90 ${name}`);
    await shot(p, `20-cards-chat-${name}-1280`);
  }
  // A press in a group opens the choice with that card picked.
  await mine.click();
  const panel = pageA.getByTestId('listening-draft-panel');
  await expect(panel).toBeVisible({ timeout: STEP });
  // Picked from under itself, the card stands open in the choice (D83), with Change and Remove.
  await expect(visible(pageA, 'listening-topic-change'), 'the card is picked').toBeVisible({ timeout: STEP });
  await expect(visible(pageA, 'listening-topic-remove')).toBeVisible();
  await shot(pageA, '21-press-under-story-opens-choice-1280');
  await visible(pageA, 'listening-panel-close').click();
  await expect(panel).toBeHidden();

  // The point's button goes the moment the position is taken away, with no reload.
  // UNSURE: the card's position control is PositionButtons (the pressed group opens a menu with "Clear position", then a "Remove position" dialog).
  // Closing the choice closes the panel; Meeting chat is opened again, and the card is the one in the call's panel (the chat
  // page under the call screen draws the same card).
  if (!(await panelOf(pageA).isVisible())) await pageA.getByTestId('call-chat').click();
  const card2 = panelOf(pageA).getByTestId('attachment-point').first();
  await expect(card2).toBeVisible({ timeout: STEP });
  await card2.locator('[data-testid$="-group"][aria-pressed="true"]').first().click();
  await pageA.getByRole('option', { name: 'Clear position' }).click();
  const confirm = pageA.getByRole('button', { name: 'Remove position' });
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await expect(panelOf(pageA).getByTestId(`point-start-listening-${aPoint}`), 'D90: gone at once, no reload').toHaveCount(0, { timeout: STEP });
  await shot(pageA, '22-point-position-removed-1280');
  // Put the position back (by the card, so the button returns by itself).
  await card2.locator('[data-testid="agree-group"]').click();
  const first = pageA.getByRole('option').filter({ hasNotText: 'Clear position' }).first();
  if (await first.isVisible().catch(() => false)) await first.click();
  await expect(panelOf(pageA).getByTestId(`point-start-listening-${aPoint}`)).toBeVisible({ timeout: STEP });
  for (const p of [pageA, pageB, pageK]) await p.getByTestId('call-chat-close').click();
});

test('D90, D91 (320, 375): the same under a card on a phone, and nothing at the top of the chat', async () => {
  for (const p of [pageA, pageB]) {
    await size(p, PHONE);
    await p.getByTestId('call-chat').click();
    const drawer = p.getByTestId('call-mobile-drawer');
    await expect(drawer.getByTestId('attachment-story').first()).toBeVisible({ timeout: STEP });
    await expect(p.getByTestId('call-panel-ask-topic')).toHaveCount(0);
    for (const s of [NARROW, PHONE]) {
      await size(p, s);
      await oneFilled(p, `D90 phone ${s.width}`);
      await fits(p, `D90 phone ${s.width}`);
      await drawer.getByTestId('attachment-story').first().scrollIntoViewIfNeeded();
      await shot(p, `23-cards-chat-${p === pageA ? 'A' : 'B'}-${s.width}`);
    }
    await p.getByTestId('call-chat-close').click();
    await size(p, DESKTOP);
  }
});

test('D92 (375 and 1280): while a request to you waits Request to listen is gone, Clarify stays, Accept has the focus; it is back after Not now and after the asker cancels', async () => {
  for (const [what, s] of [['phone', PHONE], ['desktop', DESKTOP]] as const) {
    await size(pageB, s);
    // The layout follows the width a moment later: wait for this size's own Clarify (the step card's on a phone, the one above
    // the tray on a desktop) and for it to stand still.
    const own = what === 'phone' ? pageB.getByTestId('next-step') : pageB.getByTestId('call-ask-pair');
    await expect(own.locator('[data-testid="call-clarify"], [data-testid="call-transcribe"]').first()).toBeVisible({ timeout: STEP });
    const before = await restingBox(clarify(pageB));
    await askB(pageA);
    await expect(notice(pageB)).toBeVisible({ timeout: STEP });
    await expect(ask(pageB), `${what}: Request to listen is not shown while a request waits`).toHaveCount(0);
    await expect(clarify(pageB), `${what}: Clarify is still there`).toBeVisible();
    const during = await boxOf(clarify(pageB));
    expect(Math.abs(during.width - before.width) + Math.abs(during.height - before.height), `${what}: Clarify keeps its size`).toBeLessThanOrEqual(2);
    expect.soft(Math.abs(during.x - before.x) + Math.abs(during.y - before.y), `${what}: Clarify keeps its place`).toBeLessThanOrEqual(2);
    await expect(notice(pageB).getByTestId('listening-accept'), `${what}: Accept has the focus`).toBeFocused({ timeout: STEP });
    // D93: nothing else on screen is filled, so Accept is (a position pressed on the chat page under the call does not count).
    await expect(notice(pageB).getByTestId('listening-accept'), `${what}: Accept is filled`).toHaveClass(/bg-blue-600/, { timeout: STEP });
    await oneFilled(pageB, `D92 ${what}`);
    await shot(pageB, `30-request-waits-${what}`);
    if (what === 'phone') {
      await size(pageB, NARROW);
      await shot(pageB, '30-request-waits-phone-320');
      await size(pageB, PHONE);
      await notice(pageB).getByTestId('listening-not-now').click();
      await expect(ask(pageB), 'back after Not now').toBeVisible({ timeout: STEP });
    } else {
      await visible(pageA, 'listening-waiting-cancel').click();
      await expect(notice(pageB)).toHaveCount(0, { timeout: STEP });
      await expect(ask(pageB), 'back after the asker cancels').toBeVisible({ timeout: STEP });
    }
    await shot(pageB, `31-request-gone-${what}`);
  }
});

test('D94 (1280, 375, 320): × closes the choice and forgets it; "Show all" and "Show less"; headings, canvases folded, a search opens the headings with a hit', async () => {
  await size(pageA, DESKTOP);
  await ask(pageA).click();
  await chipOf(pageA, B).click({ timeout: STEP });
  await expect(visible(pageA, 'listening-topic-search')).toBeVisible({ timeout: STEP });
  for (const heading of ['In this chat', 'Your stories', 'Your points']) await expect(pageA.getByText(heading, { exact: true }).first(), `heading "${heading}"`).toBeVisible({ timeout: STEP });
  await expect(pageA.locator('[data-testid^="listening-topic-group-"]').first()).toBeVisible();
  // UNSURE: this walk has no canvases, so "each canvas by its name, folded" is not seen here; pictures of the headings only.
  await shot(pageA, '40-choice-headings-1280');
  await visible(pageA, 'listening-topic-search').fill('river');
  await expect(visible(pageA, `listening-topic-story-${aStory}`), 'a search shows what it finds').toBeVisible({ timeout: STEP });
  await shot(pageA, '41-choice-search-hit-1280');
  await visible(pageA, `listening-topic-story-${aStory}`).click();
  // A desktop's picked story stands open in full (D55): there is no arrow there, so no "Show all" either (D94 puts the words
  // where the arrow is: a phone's steps and the notice, below).
  await expect(visible(pageA, 'listening-topic-change')).toBeVisible();
  await expect(visible(pageA, 'topic-open-mark')).toHaveCount(0);
  await shot(pageA, '42-choice-picked-1280');
  await expect(visible(pageA, 'listening-topic-remove')).toBeVisible();
  await oneFilled(pageA, 'D94 picked, desktop');
  await visible(pageA, 'listening-panel-close').click();
  await expect(pageA.getByTestId('listening-draft-panel'), '× closes it').toBeHidden();
  await ask(pageA).click();
  await chipOf(pageA, B).click({ timeout: STEP });
  await expect(visible(pageA, 'listening-topic-search')).toBeVisible({ timeout: STEP });
  await expect(visible(pageA, 'listening-topic-selected-line'), 'it opens empty: × forgot the choice').toHaveCount(0);
  await expect(visible(pageA, 'listening-topic-change')).toHaveCount(0);
  await visible(pageA, 'listening-panel-close').click();

  // the same on a phone
  await size(pageA, PHONE);
  await ask(pageA).click();
  await chipOf(pageA, B).click({ timeout: STEP });
  await visible(pageA, 'listening-topic-search').fill('river');
  await visible(pageA, `listening-topic-story-${aStory}`).click();
  await expect(visible(pageA, 'listening-topic-selected-line'), 'phone: the story is picked').toBeVisible({ timeout: STEP });
  for (const s of [NARROW, PHONE]) {
    await size(pageA, s);
    await expect(visible(pageA, 'listening-topic-selected-line').getByTestId('topic-open-mark')).toBeVisible();
    await oneFilled(pageA, `D94 picked, ${s.width}`);
    await fits(pageA, `D94 picked, ${s.width}`);
    await shot(pageA, `43-choice-picked-${s.width}`);
  }
  const mark = visible(pageA, 'listening-topic-selected-line').getByTestId('topic-open-mark');
  await expect(mark).toHaveText(/Show all/);
  await visible(pageA, 'listening-topic-selected-line').click();
  await expect(mark).toHaveText(/Show less/);
  await shot(pageA, '44-choice-show-less-375');
  await visible(pageA, 'listening-topic-selected-line').click();
  await expect(mark).toHaveText(/Show all/);
  await visible(pageA, 'listening-panel-close').click();
  await expect(pageA.getByTestId('call-mobile-drawer')).toHaveCount(0);
  await ask(pageA).click();
  await chipOf(pageA, B).click({ timeout: STEP });
  await expect(visible(pageA, 'listening-topic-selected-line'), 'phone: it opens empty').toHaveCount(0);
  await expect(visible(pageA, 'listening-topic-change')).toHaveCount(0);
  await visible(pageA, 'listening-topic-search').fill('lighthouse');
  await shot(pageA, '45-choice-search-hit-375');
  await visible(pageA, 'listening-panel-close').click();
  await size(pageA, DESKTOP);
});

test('D96, D97, D98 (1280): Your Mirror in a call: the arrow left of the tabs, no Clarify in a thread, a story draft with the same buttons as a point draft, "Open meeting chat" filled after a publish', async () => {
  // B transcribes; the spoken line is written to the room (fake audio has no words). TEST's transcription provider may refuse: not asserted.
  await size(pageB, DESKTOP);
  await pageB.getByTestId('call-transcribe').click();
  await confirmStart(pageB); // D128
  await expect(pageB.getByTestId('call-clarify')).toBeVisible({ timeout: 60_000 });
  const room = await ok<{ id: string }>(admin.from('transcribe_rooms').select('id').eq('conversation_id', conv).is('ended_at', null).single(), 'room');
  const seat = await ok<{ id: string }>(admin.from('transcribe_room_members').select('id').eq('room_id', room.id).eq('profile_id', B.user.id).single(), 'seat');
  await ok(admin.from('transcribe_messages').insert({ room_id: room.id, member_id: seat.id, text: SPOKEN, spoken_at: new Date().toISOString() }), 'line');

  const b = panelOf(pageB);
  await expect(b.getByTestId('call-mirror-tab')).toBeVisible({ timeout: STEP }); // round 9, D114: that press opened Your Mirror
  // A desktop's Clarify is the one above the tray (D69); the tab draws its own only where the tray has none.
  await expect(pageB.getByTestId('call-clarify'), 'the list keeps its Clarify button').toBeVisible({ timeout: STEP });
  await shot(pageB, '50-mirror-list-1280');
  await pageB.getByTestId('call-clarify').click();
  const frame = b.getByTestId('call-mirror-frame');
  await expect(frame).toBeVisible({ timeout: 30_000 });
  // D96: the thread's way back is the arrow, left of the tabs, and there is no Clarify button in the thread.
  const arrow = b.getByTestId('thread-back');
  await expect(arrow).toBeVisible({ timeout: STEP });
  await expect(b.getByTestId('mirror-clarify'), 'D96: no Clarify button in an open thread').toHaveCount(0);
  const [a0, t0, t1] = [await boxOf(arrow), await boxOf(b.getByTestId('call-tab-mirror')), await boxOf(b.getByTestId('call-tab-chat'))];
  expect(a0.x + a0.width, 'the arrow is left of the tabs').toBeLessThanOrEqual(Math.min(t0.x, t1.x) + 1);
  expect(a0.y, 'on the tabs\' row').toBeLessThanOrEqual(t0.y + t0.height);
  expect(a0.width, 'a 40 px target').toBeGreaterThanOrEqual(39);
  await expect(arrow).toHaveAccessibleName('Back');
  await expect(arrow, 'no word beside the arrow').toHaveText('');
  await shot(pageB, '51-mirror-thread-arrow-1280');

  // D97: the point draft (made by the stand-in model from the spoken line).
  const point = frame.getByRole('article', { name: /Draft point/ });
  await expect(point, 'a point draft is made').toBeVisible({ timeout: 60_000 }); // UNSURE: relies on the stub reading STUB- lines of the spoken text
  const actions = (card: Locator) => card.locator('[data-testid^="clarify-actions-"]').first();
  const [pa, pc] = [await boxOf(actions(point)), await boxOf(point)];
  expect(pa.y, 'D97: the buttons are at the bottom of the point draft').toBeGreaterThan(pc.y + pc.height * 0.5);
  expect(pa.x + pa.width, 'on the right').toBeGreaterThan(pc.x + pc.width - 60);
  const order = async (card: Locator) => (await Promise.all(['edit', 'delete', 'mention'].map(async (k) => {
    const l = card.locator(`[data-testid^="clarify-${k}-"]`).first();
    return (await l.count()) ? [k, (await boxOf(l)).x] as const : null;
  }))).filter((x) => x !== null).sort((x, y) => x![1] - y![1]).map((x) => x![0]);
  expect(await order(point), 'a point draft: edit, delete, Mention').toEqual(['edit', 'delete', 'mention']);
  await shot(pageB, '52-point-draft-buttons-1280');

  await point.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  const publishPoint = frame.locator('[data-testid^="clarify-publish-"]:visible').first();
  await expect(publishPoint).toBeEnabled({ timeout: STEP });
  await publishPoint.click();
  await shot(pageB, '53-published-point-story-question-1280');

  // D97: the story draft that comes after the point (the stand-in model offers reasons; picking one drafts the story).
  await frame.getByRole('button', { name: /^Why I came to this through/ }).first().click();
  const story = frame.locator('[data-card="story"]').last();
  await expect(story, 'a story draft is made').toBeVisible({ timeout: 60_000 });
  const [sa, sc] = [await boxOf(actions(story)), await boxOf(story)];
  expect(sa.y, 'D97: the story draft\'s buttons are at the bottom too').toBeGreaterThan(sc.y + sc.height * 0.5);
  expect(sa.x + sa.width, 'on the right').toBeGreaterThan(sc.x + sc.width - 60);
  expect(await order(story), 'a story draft: edit and delete, no Mention').toEqual(['edit', 'delete']);
  await shot(pageB, '54-story-draft-buttons-1280');

  // D98: once the story is published too, "Open meeting chat" stands before "Another point". Round 9, D110 (it replaced D22's yielding): on a desktop
  // Request to listen was filled first and keeps it, so "Open meeting chat" arrives blue-bordered; on a phone it is the filled one (the next step).
  const storyId = (await story.getAttribute('data-testid'))!.replace('clarify-draft-', '');
  await frame.getByTestId(`clarify-publish-${storyId}`).click();
  const confirm = pageB.getByRole('alertdialog');
  if (await confirm.isVisible({ timeout: 3_000 }).catch(() => false)) await confirm.getByRole('button', { name: /Publish/ }).last().click();
  const open = frame.getByTestId('clarify-open-meeting-chat');
  await expect(open).toBeVisible({ timeout: 30_000 });
  await pageB.mouse.move(2, 2); // the pointer rests where Publish was: off it, so the colour read is not the hover one
  expect(await isFilled(open), 'D110: it arrives blue-bordered beside a filled Request to listen').toBe(false);
  expect(await isFilled(ask(pageB)), 'D110: Request to listen keeps its fill').toBe(true);
  const another = frame.getByTestId('clarify-another');
  await expect(another).toBeVisible();
  expect(await isFilled(another), 'D98: Another point is not filled').toBe(false);
  await oneFilled(pageB, 'D98 after publishing');
  await shot(pageB, '55-published-open-meeting-chat-1280');

  // D98 (review r2, r6): others write after the story, more than a page of messages, so the story's card is neither the chat's newest message
  // nor among the messages Meeting chat loads first: the press must still land on that card.
  const { published_story_id: sid } = await ok<{ published_story_id: string }>(admin.from('clarify_drafts').select('published_story_id').eq('id', storyId).single(), 'the published story');
  const storyCard = await ok<{ id: string }>(admin.from('chat_messages').select('id').eq('conversation_id', conv).eq('attachment_kind', 'story')
    .eq('attachment_id', sid).is('deleted_at', null).single(), 'the published story\'s own card');
  storyCardId = storyCard.id;
  const after = Array.from({ length: 60 }, (_, i) => ({ conversation_id: conv, author_id: A.user.id, body: `written after the story ${i + 1}` }));
  // Five at a time, as people write: all 60 in one insert kept TEST's realtime server busy for about 15 s, after which it dropped what waited,
  // the next test's request to listen among it.
  for (let i = 0; i < after.length; i += 5) {
    await ok(admin.from('chat_messages').insert(after.slice(i, i + 5)), 'messages after the story');
    await pageB.waitForTimeout(1_500);
  }

  await open.click();
  await expect(b.getByTestId('composer'), 'Meeting chat is in front').toBeVisible({ timeout: STEP });
  const published = b.locator(`[data-msg="${storyCard.id}"]`);
  await expect(published, 'the story\'s own card is in view, though 60 messages came after it').toBeInViewport({ timeout: STEP });
  // round 7 VQA: a picture taken while the card still loads shows grey boxes, not the card the row names. The story's card exists only once
  // it has loaded (its loading box has no test id, review r18), and it must still be in view after it grew.
  await expect(published.getByTestId('attachment-story'), 'the story card has loaded, in view').toBeInViewport({ timeout: STEP });
  await shot(pageB, '56-meeting-chat-published-card-1280');

  // back to the list: Clarify button again
  await b.getByTestId('call-tab-mirror').click();
  if (await b.getByTestId('thread-back').isVisible().catch(() => false)) await b.getByTestId('thread-back').click();
  await expect(b.getByTestId('thread-back')).toHaveCount(0);
  await expect(pageB.getByTestId('call-clarify')).toBeVisible({ timeout: STEP });
  await pageB.getByTestId('call-chat-close').click();
});

test('D96, D97, D98 (320, 375): the arrow in the thread, the draft buttons and "Open meeting chat" on a phone', async () => {
  await size(pageB, PHONE);
  await pageB.getByTestId('call-chat').click();
  const drawer = pageB.getByTestId('call-mobile-drawer');
  await drawer.getByTestId('call-tab-mirror').click();
  await expect(drawer.getByTestId('mirror-clarify'), 'the list keeps Clarify').toBeVisible({ timeout: STEP });
  for (const s of [NARROW, PHONE]) { await size(pageB, s); await shot(pageB, `56-mirror-list-${s.width}`); }
  // open the newest thread in the list
  await drawer.getByTestId('call-mirror-threads').locator('[data-testid="message"]').first().click();
  await expect(drawer.getByTestId('thread-back')).toBeVisible({ timeout: STEP });
  await expect(drawer.getByTestId('mirror-clarify'), 'no Clarify button in an open thread').toHaveCount(0);
  for (const s of [NARROW, PHONE]) {
    await size(pageB, s);
    const [arrow, tab] = [await boxOf(drawer.getByTestId('thread-back')), await boxOf(drawer.getByTestId('call-tab-mirror'))];
    // At 320 px the arrow may stand on the line under the tabs when the row is too narrow (D96): either is allowed, both are shot.
    expect(arrow.x + arrow.width <= tab.x + 1 || arrow.y >= tab.y + tab.height - 1, `${s.width}: the arrow is left of the tabs or just under them`).toBe(true);
    await fits(pageB, `D96 ${s.width}`);
    await oneFilled(pageB, `D96 ${s.width}`);
    await shot(pageB, `57-mirror-thread-arrow-${s.width}`);
  }
  const buttons = drawer.locator('[data-testid^="clarify-actions-"]');
  if (await buttons.count()) {
    for (const s of [NARROW, PHONE]) {
      await size(pageB, s);
      await buttons.last().scrollIntoViewIfNeeded();
      await shot(pageB, `58-draft-buttons-${s.width}`);
    }
  }
  // D98 on a phone (review round 11: the walk passed with the button missing, and never pressed it): the thread is the one the story was
  // published from, so its button is there, and the press lands on the story's own card in Meeting chat.
  // Review round 12: at both widths, filled and on screen, Another point blue-bordered; pressed at the narrowest; the card found by its id.
  const open = drawer.getByTestId('clarify-open-meeting-chat').last();
  await expect(open, 'D98: Open meeting chat on a phone').toBeAttached({ timeout: STEP });
  for (const s of [PHONE, NARROW]) {
    await size(pageB, s);
    await open.scrollIntoViewIfNeeded();
    await expect(open, `${s.width}: in view`).toBeInViewport({ ratio: 1 });
    expect(await isFilled(open), `${s.width}: Open meeting chat is filled`).toBe(true);
    expect(await isFilled(drawer.getByTestId('clarify-another').last()), `${s.width}: Another point is not filled`).toBe(false);
    await oneFilled(pageB, `D98 ${s.width}`);
    await shot(pageB, `59-open-meeting-chat-${s.width}`);
  }
  expect(storyCardId, 'the desktop walk published the story').not.toBe('');
  await open.click();
  await expect(drawer.getByTestId('composer'), 'Meeting chat is in front').toBeVisible({ timeout: STEP });
  await expect(drawer.locator(`[data-msg="${storyCardId}"]`), 'the story\'s own card is in view on a phone').toBeInViewport({ timeout: STEP });
  await expect(drawer.locator(`[data-msg="${storyCardId}"]`).getByTestId('attachment-story'), 'the story card has loaded, in view on a phone').toBeInViewport({ timeout: STEP });
  await shot(pageB, '59b-meeting-chat-published-card-320');
  await pageB.getByTestId('call-chat-close').click();
  await size(pageB, DESKTOP);
});

test('D99, D100, D102 (1280, 375, 320): a round in a group of three: Remind roles for everyone, the pair large in every window, the sheet leaves the pictures in view', async () => {
  // Nothing before the round starts.
  for (const p of [pageA, pageB, pageK]) { await size(p, DESKTOP); if (await panelOf(p).isVisible()) await p.getByTestId('call-chat-close').click(); }
  await expect(visible(pageK, 'remind-roles'), 'not before a round').toHaveCount(0);
  // A asks B about the point; while the request waits there is no Remind roles either.
  await askB(pageA, { search: 'equal power', testid: `listening-topic-point-${aPoint}` });
  await size(pageB, PHONE);
  await expect(notice(pageB)).toBeVisible({ timeout: STEP });
  await expect(visible(pageK, 'remind-roles'), 'not while a request waits').toHaveCount(0);
  await expect(pageK.getByTestId('call-round-line')).toHaveCount(0);
  await notice(pageB).getByTestId('listening-accept').click();
  const [a, b] = [panelOf(pageA), sheetOf(pageB)];
  await expect(b.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: STEP });
  await expect(a.getByTestId('listening-speaker-rating-card')).toBeVisible({ timeout: STEP });

  // D100: the same layout in every window; K, a watcher, sees the pair large on top and the third small below.
  const pairOf = async (p: Page) => ({ pinned: await p.getByTestId('meeting-pinned-tile').count(), pair: (await p.getByTestId('meeting-pinned-tile').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; }))), strip: await p.getByTestId('call-strip').isVisible().catch(() => false) });
  await pageA.getByTestId('round-hide').click();
  await expect(panelOf(pageA)).toBeHidden();
  const [pa, pk] = [await pairOf(pageA), await pairOf(pageK)];
  for (const [name, w] of [['A', pa], ['K', pk]] as const) {
    expect(w.pinned, `D100 ${name}: the pair is large and pinned`).toBe(2);
    expect(w.strip, `D100 ${name}: the third is small in a row below`).toBe(true);
    expect(Math.abs(w.pair[0]!.w - w.pair[1]!.w), `D100 ${name}: the pair is the same size`).toBeLessThanOrEqual(2);
    expect(Math.abs(w.pair[0]!.y - w.pair[1]!.y), `D100 ${name}: side by side`).toBeLessThanOrEqual(2);
  }
  const strip = await boxOf(pageK.getByTestId('call-strip'));
  expect(strip.y, 'D100: the row is below the pair').toBeGreaterThanOrEqual(pk.pair[0]!.y + pk.pair[0]!.h - 2);
  expect(Math.abs(pk.pair[0]!.w - pa.pair[0]!.w), 'D100: A and K draw the pair alike').toBeLessThanOrEqual(3);
  await size(pageB, DESKTOP);
  expect((await pairOf(pageB)).pinned, 'D100 B on a desktop').toBe(2);
  await shot(pageB, '60-round-desktop-B-1280');
  await size(pageB, PHONE);
  await shot(pageA, '60-round-desktop-A-1280');
  await shot(pageK, '60-round-desktop-K-1280');

  // D99: the line under the top bar, for K; nothing covers a picture.
  const line = pageK.getByTestId('call-round-line');
  await expect(line).toBeVisible({ timeout: STEP });
  await expect(line).toContainText('are in a listening round');
  await expect(line.getByTestId('call-see-round')).toHaveText('See the round');
  const lb = await boxOf(line);
  for (const t of await tiles(pageK)) expect(t.y, 'D99: the line covers no picture').toBeGreaterThanOrEqual(lb.y + lb.height - 1);
  await oneFilled(pageK, 'D99 line');
  const remind = line.getByTestId('remind-roles');
  await expect(remind).toContainText('Remind roles');
  await remind.hover();
  await expect(pageK.getByText(/^Remind .* and .* to stay in their roles$/).first(), 'D99: the hint on hover').toBeVisible({ timeout: STEP });
  await pageK.mouse.move(2, 2);
  await remind.focus();
  await expect(pageK.getByText(/^Remind .* and .* to stay in their roles$/).first(), 'D99: the hint on keyboard focus').toBeVisible({ timeout: STEP });
  // The pair reaches it in the panel's header (A) and the sheet (B).
  await pageA.locator('[data-testid="call-round-return"]:visible, [data-testid="call-return-to-round"]:visible').first().click();
  await expect(a.getByTestId('remind-roles'), 'D99: the speaker has it in the panel').toBeVisible({ timeout: STEP });
  await expect(b.getByTestId('remind-roles'), 'D99: the listener has it in the sheet').toBeVisible({ timeout: STEP });
  // Round 10, D120: in the round's header it is quiet, blue text without a border or a fill, on the desktop and the phone.
  for (const [p, where] of [[a, 'panel'], [b, 'sheet']] as const) {
    const look = await p.getByTestId('remind-roles').evaluate((e) => { const c = getComputedStyle(e); return [c.borderTopWidth, c.backgroundColor]; });
    expect(look, `D120: quiet in the ${where}`).toEqual(['0px', 'rgba(0, 0, 0, 0)']);
  }
  await shot(pageA, '61-remind-in-panel-A-1280');
  await remind.click();
  await expect(visible(pageK, 'listening-reminder-notice')).toHaveText('Reminder sent.', { timeout: STEP });
  await expect(visible(pageA, 'listening-reminder-notice')).toHaveText(/reminds you both of your roles\.$/, { timeout: STEP });
  await expect(visible(pageB, 'listening-reminder-notice')).toHaveText(/reminds you both of your roles\.$/, { timeout: STEP });
  await expect(remind, 'the button rests after a press').toHaveAttribute('data-resting', '');
  await expect(remind).toHaveAttribute('aria-disabled', 'true');
  await shot(pageK, '62-reminder-sent-K-1280');
  await shot(pageA, '62-reminder-notice-A-1280');
  // UNSURE: "everyone else" sees "{name} reminds {A} and {B} of their roles." — a fourth person would show it; only the pair's and presser's sentences are asserted here.

  // D99 and D102 on phones: K's line (the bell alone if the words do not fit), the pair's sheet with Remind roles, the pictures kept in view.
  await size(pageK, PHONE);
  for (const s of [NARROW, PHONE]) {
    await size(pageK, s);
    await expect(pageK.getByTestId('call-round-line').getByTestId('remind-roles')).toBeVisible();
    await fits(pageK, `D99 line ${s.width}`);
    await oneFilled(pageK, `D99 line ${s.width}`);
    await shot(pageK, `63-round-line-K-${s.width}`);
  }
  for (const s of [NARROW, PHONE]) {
    await size(pageB, s);
    await expect(b.getByTestId('remind-roles'), `${s.width}: Remind roles in the sheet`).toBeVisible();
    await shot(pageB, `64-sheet-remind-B-${s.width}`);
  }
  await roomForPictures(pageB, b.getByTestId('listening-topic-line'), 'D102 number needed', '65-room-number-needed-B');
  await pageK.getByTestId('call-see-round').click();
  // A watcher's round opens in the chat's sheet (the pair's is their step card).
  const kSheet = pageK.getByTestId('call-mobile-drawer');
  await expect(kSheet).toBeVisible({ timeout: STEP });
  if (await kSheet.getByTestId('listening-topic-line').count()) await roomForPictures(pageK, kSheet.getByTestId('listening-topic-line'), 'D102 a watcher', '66-room-watcher-K', kSheet);
  else await shot(pageK, '66-room-watcher-K-375'); // UNSURE: a watcher's sheet may carry no topic line to open
  await size(pageK, DESKTOP);
  await pageK.getByTestId('call-chat-close').click().catch(() => undefined);
  await oneFilled(pageA, 'D99 panel');
  await oneFilled(pageB, 'D99 sheet');
  // the rest rests and comes back
  // K's round is open in the panel now, whose own Remind roles is the one drawn (the line gives way to it).
  await expect(pageK.locator('[data-testid="remind-roles"]:visible').first(), 'the button is back after 10 seconds').not.toHaveAttribute('data-resting', '', { timeout: 20_000 });
});

test('D102 (320, 375): the pair keeps its room in every step: both answered, 10/10 and ended; D93: Accept is filled with the ended round\'s result open', async () => {
  const [a, b] = [panelOf(pageA), sheetOf(pageB)];
  await size(pageA, DESKTOP);
  if (await a.isHidden()) await pageA.locator('[data-testid="call-round-return"]:visible, [data-testid="call-return-to-round"]:visible').first().click();
  await rate(pageA, 'speaker', 1);
  await rate(pageB, 'listener', 2);
  await expect(a.getByTestId('listening-shared-understanding')).toContainText('/10', { timeout: STEP });
  await expect(b.getByTestId('listening-shared-understanding')).toContainText('/10', { timeout: STEP });
  await roomForPictures(pageB, b.getByTestId('listening-topic-line'), 'D102 both answered', '67-room-both-answered-B');
  for (const p of [pageA, pageB]) await toTen(p);
  await expect(a.getByTestId('listening-good-news')).toBeVisible({ timeout: STEP });
  await roomForPictures(pageB, null, 'D102 10/10', '68-room-ten-B');
  await a.getByTestId('listening-end-round-main').click();
  await expect(b.getByTestId('listening-ended-notice')).toBeVisible({ timeout: STEP });
  await roomForPictures(pageB, null, 'D102 ended', '69-room-ended-B');
  // After the end: no Remind roles for anyone (D99).
  await expect(visible(pageK, 'remind-roles'), 'not after the round').toHaveCount(0);
  await expect(pageK.getByTestId('call-round-line')).toHaveCount(0);
  await expect(visible(pageA, 'remind-roles')).toHaveCount(0);

  // D93: the ended round's result stays open on B's phone while A asks again: Accept is filled, and alone.
  await size(pageB, PHONE);
  await askB(pageA);
  await expect(notice(pageB)).toBeVisible({ timeout: STEP });
  await expect(b.getByTestId('listening-ended-notice'), 'the ended round\'s result is still open').toBeVisible();
  await expect.poll(() => isFilled(notice(pageB).getByTestId('listening-accept')), { message: 'D93: Accept is filled', timeout: STEP }).toBe(true);
  await oneFilled(pageB, 'D93');
  for (const s of [NARROW, PHONE]) { await size(pageB, s); await shot(pageB, `70-accept-filled-ended-result-${s.width}`); }
  await size(pageB, PHONE);
  await notice(pageB).getByTestId('listening-not-now').click();
  await expect(notice(pageB)).toHaveCount(0);
  // The ended round's result stands where the step card is, as it did before the request: closed, Request to listen is back.
  await b.getByTestId('listening-panel-close').click();
  await expect(ask(pageB)).toBeVisible({ timeout: STEP });
  await shot(pageB, '71-after-not-now-375');

  // D92: after a round Accept started ends, Request to listen is back.
  await askB(pageA);
  await notice(pageB).getByTestId('listening-accept').click();
  await expect(ask(pageB), 'D92: the button stays away while the round runs').toHaveCount(0);
  await expect(visible(pageA, 'listening-end-round-button')).toBeVisible({ timeout: STEP });
  await visible(pageA, 'listening-end-round-button').click();
  await visible(pageA, 'listening-end-confirm-yes').click();
  await expect(ask(pageA), 'D92: back after the round').toBeVisible({ timeout: STEP });
  if (await b.getByTestId('listening-panel-close').isVisible().catch(() => false)) await b.getByTestId('listening-panel-close').click();
  await size(pageB, DESKTOP);
  expect(crashes).toEqual([]);
});

test('D103 (375, 320, 1280): one way back on the transcript page in a call; on a phone the transcription is a mark beside the time', async () => {
  // UNSURE: TEST's transcription provider refuses (403), so the amber "Live text stalled" mark is expected; no live text is asserted.
  // The page is opened the way a person in the call opens it: the transcription's Open room (the mark's list on a phone, the
  // label on a desktop). The call stays up behind the "Return to call" bar.
  // On a phone through the mark's list; on a desktop the label shows its buttons. Asked by size, not by whether a toggle is there:
  // just after a resize the phone's toggle is still on screen and then removed (the walk's own race, round 7 review r4).
  const goTranscript = async (p: Page, phone: boolean) => {
    if (phone) await p.locator('[data-testid="call-activity-toggle"]:visible').click();
    await p.locator('[data-testid="call-transcribe-open-room"]:visible').first().click();
  };
  await size(pageB, PHONE);
  const top = pageB.getByTestId('call-top-row');
  await expect(top).toBeVisible();
  const mark = top.getByTestId('call-activity');
  await expect(mark, 'D103: the transcription is a mark in the top row').toBeVisible({ timeout: 60_000 });
  for (const s of [NARROW, PHONE]) { await size(pageB, s); await shot(pageB, `80-mark-beside-time-${s.width}`); }
  await expect(pageB.getByTestId('call-screen-status'), 'the time stays').toHaveText(/\d+:\d\d/);
  const toggle = top.getByTestId('call-activity-toggle');
  await toggle.click();
  const list = pageB.getByTestId('call-activity-list');
  await expect(list.getByRole('button', { name: /Stop/ }).first()).toBeVisible({ timeout: STEP });
  await expect(list.getByRole('button', { name: /Open room/ }).first()).toBeVisible();
  await oneFilled(pageB, 'D103 list');
  for (const s of [NARROW, PHONE]) { await size(pageB, s); await shot(pageB, `81-activity-list-${s.width}`); }
  await toggle.click();

  for (const s of [PHONE, NARROW, DESKTOP]) {
    await size(pageB, s);
    await goTranscript(pageB, s.width < 1024);
    await expect(pageB.getByTestId('call-bar-return'), `${s.width}: the Return to call bar shows`).toBeVisible({ timeout: STEP });
    await expect(pageB.locator('[data-testid="transcribe-top-back"]:visible'), `${s.width}: the page's own Back is hidden while the bar shows`).toHaveCount(0);
    await shot(pageB, `82-transcript-one-way-back-${s.width}`);
    await pageB.getByTestId('call-bar-return').click();
    await expect(pageB.getByTestId('call-screen')).toBeVisible({ timeout: STEP });
  }
  // UNSURE: "Back outside a call" cannot be walked without leaving the call; it is covered by the page's own tests.
});

test('D104 (320, 375): the meeting-link page on a phone has the microphone and camera buttons, each with its device arrow', async () => {
  const page = await openAs(N, `/m/${code}`, PHONE);
  await expect(page.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 60_000 });
  for (const s of [NARROW, PHONE]) {
    await size(page, s);
    await expect(page.getByTestId('guest-tile')).toBeVisible();
    for (const section of ['mic', 'cam'] as const) {
      const pill = page.getByTestId(`device-pill-${section}`);
      await expect(pill, `${s.width}: the ${section} button with its arrow`).toBeVisible({ timeout: STEP });
      await expect(pill.getByRole('button').first()).toBeVisible();
      await expect(pill.getByTestId(`device-menu-${section}`), `${s.width}: its arrow`).toBeVisible();
      const [arrow, whole] = [await boxOf(pill.getByTestId(`device-menu-${section}`)), await boxOf(pill)];
      expect(whole.x + whole.width, `${s.width}: ${section} fits the screen`).toBeLessThanOrEqual(s.width + 1);
      expect(arrow.x, `${s.width}: the arrow is inside its pill`).toBeGreaterThanOrEqual(whole.x - 1);
    }
    // Round 10, D119 (it replaced "beside, or under below 304 px"): one pill, as on the desktop, no gap between the arrow and its circle.
    for (const section of ['mic', 'cam']) {
      const [pill, arrow, circle] = [await boxOf(page.getByTestId(`device-pill-${section}`)), await boxOf(page.getByTestId(`device-menu-${section}`)), await boxOf(page.getByTestId(`device-pill-${section}`).getByRole('button').last())];
      expect(Math.abs(circle.x - (arrow.x + arrow.width)), `${s.width}: ${section}, no gap between the arrow and its button`).toBeLessThanOrEqual(1);
      expect(Math.abs((arrow.y + arrow.height / 2) - (circle.y + circle.height / 2)), `${s.width}: ${section}, on one line`).toBeLessThanOrEqual(1);
      expect(Math.abs((circle.x + circle.width) - (pill.x + pill.width)), `${s.width}: ${section}, the pill ends with the circle`).toBeLessThanOrEqual(1);
    }
    await fits(page, `D104 ${s.width}`);
    await oneFilled(page, `D104 ${s.width}`);
    await shot(page, `90-link-page-devices-${s.width}`);
  }
  // A device can be chosen there: the microphone's arrow opens its list.
  await page.getByTestId('device-menu-mic').click();
  await expect(page.getByTestId('device-menu').first()).toBeVisible({ timeout: STEP });
  await shot(page, '91-link-page-device-list-375');
  // UNSURE: the separate device button of the old page has no known test id; its absence is judged from the pictures.
  expect(crashes).toEqual([]);
});

test('the call ends for all and nothing crashed', async () => {
  for (const p of [pageA, pageB, pageK]) await p.getByTestId('chat-call-leave').click().catch(() => undefined);
  expect(crashes).toEqual([]);
});
