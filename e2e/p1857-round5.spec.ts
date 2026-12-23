/**
 * @file p1857-round5.spec.ts
 * @description P1857 round 5 (founder's look, 2026-12-18): the founder's walk in one real meeting call of two on TEST, then
 * a third person who knocks. Every row of "Every state of a desktop call" that two people can reach is checked and its
 * picture saved, with D59 (devices before the call), D60 (how much of a picture is cut), D69 (Clarify in one fixed place),
 * D70 (this call's Clarifies), D72 (the request notice) and D74 ("ended the round" once). The phone is the same window at
 * 370 x 674, as the founder tests it. No model runs: Clarify's run is answered here and the spoken line is written to the room.
 * Pictures go to test-results/p1857-round5-walk (git-ignored), numbered as in the spec's "The founder's walk".
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round5.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { ok, purgeChatFor, signIn, RUN } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SHOTS = 'test-results/p1857-round5-walk';
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 370, height: 674 };
const STEP = 20_000;
const LONG = 'A long walk along the river taught me something about planning that I did not expect to learn there at all, and it took me weeks to see it clearly: lighthouse.';

test.use({
  trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP,
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream=device-count=2'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let A: TestUser; // the host, with stories
let B: TestUser; // joins by the link, with none
let K: TestUser; // knocks later
let conv = '';
let code = '';
let mirrorOfB = '';
let browserRef: Browser;
let pageA: Page;
let pageB: Page;
let pageK: Page;
const stories: string[] = [];
const contexts: BrowserContext[] = [];
const crashes: string[] = [];

const ask = (p: Page) => p.getByTestId('call-request-to-listen');
const panelOf = (p: Page) => p.getByTestId('call-chat-panel');
const notice = (p: Page) => p.getByTestId('listening-request-notice');
const back = (p: Page) => p.getByTestId('call-round-return');
const round = (p: Page) => p.locator('[data-testid="listening-round-panel-scroll"]:visible');
/** Clarify, or AI transcribe while nobody transcribes: the one above the tray (D69). */
const clarify = (p: Page) => p.getByTestId('call-ask-pair').locator('[data-testid="call-clarify"], [data-testid="call-transcribe"]');

async function openAs(user: TestUser, path: string): Promise<Page> {
  // P1857 D84: the browser was already allowed, so the link page asks nothing of its own (its question: p1857-round6).
  const context = await browserRef.newContext({ viewport: DESKTOP, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => crashes.push(e.message.slice(0, 200)));
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

async function size(p: Page, s: { width: number; height: number }) {
  await p.setViewportSize(s);
  await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(s.width);
}

async function shot(page: Page, name: string) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500); // colour transitions (150 ms) settle, so the picture shows the resting state
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (l: Locator): Promise<Box> => (await l.first().boundingBox())!;
function expectSameBox(was: Box, now: Box, what: string, tolerance = 1) {
  for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(now[k] - was[k]), `${what}: ${k} ${was[k]} -> ${now[k]}`).toBeLessThanOrEqual(tolerance);
}

/** D39: the stage, every picture, the tray, Clarify and the panel, where they are. */
async function parts(page: Page): Promise<Record<string, Box>> {
  return page.evaluate(() => {
    const out: Record<string, { x: number; y: number; width: number; height: number }> = {};
    const ids = ['call-stage-viewport', 'call-controls-bar', 'call-chat-panel', 'call-tile', 'call-above-tray', 'call-clarify', 'call-transcribe'];
    for (const id of ids) document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`).forEach((el, i) => {
      if (el.offsetParent === null) return;
      const { x, y, width, height } = el.getBoundingClientRect();
      out[`${id}#${i}`] = { x, y, width, height };
    });
    return out;
  });
}
/** `parts` once your own last press has settled: the same twice in a row. */
async function partsAtRest(page: Page) {
  let last = await parts(page);
  for (let i = 0; i < 20; i += 1) {
    await page.waitForTimeout(200);
    const now = await parts(page);
    if (JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  throw new Error('the call screen never came to rest');
}
function expectNothingMoved(was: Record<string, Box>, now: Record<string, Box>, when: string) {
  expect(Object.keys(now).sort(), `${when}: the same parts`).toEqual(Object.keys(was).sort());
  for (const [k, b] of Object.entries(was)) expectSameBox(b, now[k], `${when}: ${k}`);
}

/** D19: at most one filled button in view, on top at its own centre. */
async function oneFilled(page: Page, when: string) {
  const filled = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button:not([data-call-always-filled]), a[role="button"]')]
    .filter((b) => {
      if (b.offsetParent === null || getComputedStyle(b).backgroundColor !== 'rgb(37, 99, 235)') return false;
      const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top !== null && (top === b || b.contains(top));
    })
    .map((b) => (b.dataset.testid ?? b.innerText).slice(0, 40)));
  expect(filled.length, `${when}: at most one filled button (D19): ${filled.join(', ')}`).toBeLessThanOrEqual(1);
}

/** One row of "Every state of a desktop call": what stands beside Clarify, and Clarify itself, never in the panel (D69). */
async function row(page: Page, beside: 'ask' | 'back' | 'nothing', when: string) {
  await expect(clarify(page), `${when}: Clarify above the tray`).toHaveCount(1);
  await expect(clarify(page)).toBeVisible();
  await expect(ask(page), `${when}: the ask`).toHaveCount(beside === 'ask' ? 1 : 0);
  await expect(back(page), `${when}: the way back`).toHaveCount(beside === 'back' ? 1 : 0);
  await expect(panelOf(page).locator('[data-testid="mirror-clarify"]:visible, [data-testid="mirror-start-transcribing"]:visible'), `${when}: no Clarify in the panel`).toHaveCount(0);
  await oneFilled(page, when);
}

/** What is known is above what to do, and what to do ends at the panel's bottom edge (D67, D68). */
async function infoOverActions(page: Page, info: Locator, action: Locator, frame: Locator, when: string) {
  const [i, a, f] = [await boxOf(info), await boxOf(action), await boxOf(frame)];
  expect(i.y + i.height, `${when}: information is above the action`).toBeLessThanOrEqual(a.y + 1);
  expect(a.y, `${when}: the action is in the lower half`).toBeGreaterThan(f.y + f.height / 2);
}

/** D60: how much of each playing picture is cut, from the drawn box and the video's own size. */
const cuts = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLVideoElement>('[data-testid="call-tile"] video')]
  .filter((v) => v.offsetParent !== null && v.videoWidth > 0)
  .map((v) => { const r = v.getBoundingClientRect(); const box = r.width / r.height; const own = v.videoWidth / v.videoHeight; return 1 - Math.min(box, own) / Math.max(box, own); }));

async function optIn(p: Page) {
  await expect(p.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  await p.getByTestId('principle-opt-in-yes').click();
}

async function rate(page: Page, who: 'speaker' | 'listener', presses: number) {
  const card = page.locator(`[data-testid="listening-${who}-rating-card"]:visible`);
  await expect(card).toBeVisible({ timeout: STEP });
  await card.getByRole('slider').focus();
  for (let i = 0; i < presses; i += 1) await page.keyboard.press('ArrowRight');
  await card.getByRole('button', { name: 'Submit' }).click();
}

async function toTen(page: Page) {
  await page.locator('[data-testid="listening-live-sliders"]:visible').getByRole('slider').focus();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowRight');
}

/** A asks B about the long story; the panel is open on the choice. */
async function askAboutStory() {
  await ask(pageA).click();
  const p = panelOf(pageA);
  await p.getByTestId('listening-topic-search').fill('lighthouse');
  await p.getByTestId(`listening-topic-story-${stories[0]}`).click();
  await p.getByTestId('listening-draft-ask').click();
  await expect(p.getByTestId('listening-waiting-cancel')).toBeVisible({ timeout: STEP });
}

test.beforeAll(async ({ browser }) => {
  if (!isTestProjectUrl(SUPABASE_URL)) throw new Error('p1857-round5: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  browserRef = browser;
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B, K] = await Promise.all(['Ada', 'Ben', 'Kim'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  const r = await ok<{ conversation_id: string; code: string }>((await signIn(A)).client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
  await ok(admin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv), 'switch on');
  await ok(admin.from('chat_call_allow').insert([A, B, K].map((u) => ({ user_id: u.user.id }))), 'allow');
  for (const content of [LONG, 'The day I changed my mind about remote work.', 'What my first customer taught me.']) {
    const s = await ok<{ id: string }>(admin.from('stories').insert({ author_id: A.user.id, content, visibility: 'public' }).select('id').single(), 'story');
    stories.push(s.id);
  }
  // Two Clarifies from before this call, for "Earlier (2)" (D70).
  await (await signIn(B)).client.rpc('get_my_chats');
  mirrorOfB = (await ok<{ id: string }>(admin.from('chat_conversations').select('id').eq('kind', 'mirror').eq('owner_id', B.user.id).single(), 'mirror')).id;
  for (const [i, title] of ['An older talk about budgets', 'An older talk about hiring'].entries()) {
    const at = new Date(Date.now() - (2 - i) * 86_400_000).toISOString();
    const root = await ok<{ id: string }>(admin.from('chat_messages').insert({
      conversation_id: mirrorOfB, author_id: B.user.id, body: null, kind: 'clarify', created_at: at,
      forward_snapshot: { scope: 'chat', new_point: true, conversation_kind: 'circle', conversation_title: title, created_at: at },
    }).select('id').single(), 'older clarify');
    await ok(admin.from('clarify_threads').insert({ root_id: root.id, owner_id: B.user.id, scope: 'chat' }), 'older clarify thread');
  }
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B, K].filter(Boolean).map((u) => u.user.id);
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
    await step('allow', () => admin.from('chat_call_allow').delete().in('user_id', ids));
    await step('drafts', () => admin.from('clarify_drafts').delete().in('owner_id', ids));
    await step('sessions', () => admin.from('clarity_sessions').delete().in('creator_profile_id', ids));
    if (stories.length) await step('stories', () => admin.from('stories').delete().in('id', stories));
    await step('chats', () => purgeChatFor(ids, conv ? [conv] : []));
    await step('users', () => deleteTestUsers(ids));
  }
  if (failures.length) throw new Error(`p1857-round5 cleanup failed: ${failures.join('; ')}`);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of contexts.entries()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/failed-page-${i}.png` }).catch(() => undefined);
});

test('smoke, D59: the devices are chosen on the ask and the waiting pages, and the call uses them', async () => {
  pageA = await openAs(A, `/chats/c/${conv}`);
  await pageA.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await expect(pageA.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  pageB = await openAs(B, `/m/${code}`);
  const tile = pageB.getByTestId('guest-tile');
  await expect(tile).toBeVisible({ timeout: STEP });
  // D77: the arrow and its button are one pill, as in the call, on the page before it too.
  for (const [section, button] of [['mic', 'Turn off microphone'], ['cam', 'Turn on camera']] as const) {
    const [pill, arrow, circle] = await Promise.all([pageB.getByTestId(`device-pill-${section}`), pageB.getByTestId(`device-menu-${section}`), pageB.getByRole('button', { name: button })].map(async (l) => (await l.boundingBox())!));
    expect(arrow.x, `${section}: the arrow inside the pill`).toBeGreaterThanOrEqual(pill.x);
    expect(Math.abs(circle.x - (arrow.x + arrow.width)), `${section}: no gap between them`).toBeLessThanOrEqual(1);
    expect(Math.abs(circle.x + circle.width - (pill.x + pill.width)), `${section}: the pill ends with the circle`).toBeLessThanOrEqual(1);
  }
  await shot(pageB, '00-ask-page');
  await pageB.getByRole('button', { name: 'Turn on camera' }).click();
  const deviceOf = () => pageB.getByTestId('guest-preview').evaluate((v) => ((v as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0].getSettings().deviceId);
  await expect(pageB.getByTestId('guest-preview')).toBeVisible({ timeout: STEP });
  const first = await deviceOf();
  await pageB.getByTestId('device-menu-cam').click();
  const cams = pageB.getByTestId('device-menu').getByRole('radio');
  await expect(cams).toHaveCount(2, { timeout: STEP });
  await shot(pageB, '01-ask-page-device-menu');
  await pageB.getByTestId('device-menu').locator('[role="radio"][aria-checked="false"]').click();
  await expect.poll(deviceOf, { timeout: STEP }).not.toBe(first);
  const chosen = await deviceOf();
  await pageB.keyboard.press('Escape');
  await pageB.getByTestId('device-menu-mic').click();
  await expect(pageB.getByTestId('device-menu-level')).toBeVisible({ timeout: STEP });
  await shot(pageB, '01b-ask-page-microphone-menu');
  await pageB.keyboard.press('Escape');
  await pageB.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageB.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 30_000 });
  await expect(pageB.getByTestId('guest-preview')).toBeVisible({ timeout: STEP });
  await shot(pageB, '02-waiting-page');
  // The knock stands with the call's notices at the top right, and nothing of the call moves for it (D72).
  const popup = pageA.getByTestId('meeting-waiting-popup');
  await expect(popup).toBeVisible({ timeout: STEP });
  await popup.getByRole('button', { name: 'Admit' }).click();
  await expect(pageB.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  for (const p of [pageA, pageB]) await expect(p.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
  const inCall = () => pageB.evaluate(() => [...document.querySelectorAll('video')].flatMap((v) => (v.srcObject as MediaStream | null)?.getVideoTracks() ?? []).map((t) => t.getSettings().deviceId));
  await expect.poll(inCall, { timeout: STEP }).toContain(chosen);
  expect(crashes).toEqual([]);
});

test('D60, D61: no picture loses more than a tenth, at any size, with the panel open and closed', async () => {
  const close = pageA.getByTestId('meeting-ready-card').getByRole('button', { name: 'Close' });
  if (await close.isVisible()) await close.click();
  await pageA.getByTestId('chat-call-camera').click();
  await expect.poll(async () => (await cuts(pageA)).length, { timeout: 30_000 }).toBe(2);
  for (const p of [pageA, pageB]) await expect(p.getByTestId('call-screen-status')).toHaveText(/\d+:\d\d/, { timeout: STEP }); // the person let in has the time too
  await shot(pageA, '03-call-both-cameras');
  await row(pageA, 'ask', 'nothing open');
  // D78: the two buttons together stand in the tray's middle, whichever words they hold.
  for (const p of [pageA, pageB]) {
    const [left, right, tray] = await Promise.all([ask(p), clarify(p), p.getByTestId('call-controls-bar')].map(async (l) => (await l.boundingBox())!));
    expect(Math.abs((left.x + right.x + right.width) / 2 - (tray.x + tray.width / 2)), 'the pair is centred over the tray').toBeLessThanOrEqual(1.5);
  }
  for (const s of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 1900, height: 800 }]) {
    await size(pageA, s);
    for (const open of [false, true]) {
      if (open) await pageA.getByTestId('call-chat').click();
      await expect.poll(async () => Math.max(...(await cuts(pageA))), { timeout: 5_000, message: `${s.width}x${s.height}, panel ${open}` }).toBeLessThanOrEqual(0.1);
      await shot(pageA, `03-cut-${s.width}-${open ? 'panel' : 'closed'}`);
      if (open) await pageA.getByTestId('call-chat').click();
    }
  }
  await size(pageA, DESKTOP);
});

test('D63, D64, D66, D69: the choice before a request, with stories and with none', async () => {
  await ask(pageA).click();
  await optIn(pageA);
  await expect(panelOf(pageA)).toBeHidden(); // D79: the yes only opts in
  await ask(pageA).click();
  const p = panelOf(pageA);
  await expect(p.getByTestId('listening-draft-panel')).toBeVisible({ timeout: STEP });
  await expect(p.getByText('What about? (optional)')).toBeVisible();
  await expect(p.getByText('Nothing specific')).toHaveCount(0);
  await expect(p.getByTestId(`listening-topic-story-${stories[0]}`)).toBeVisible({ timeout: STEP });
  await row(pageA, 'nothing', 'the choice is open'); // round 9, D110: the ask is not shown behind your own open choice
  await shot(pageA, '04-request-with-a-list');
  await p.getByTestId('listening-topic-search').fill('nothing like this');
  await expect(p.getByText('Nothing matches')).toBeVisible();
  await p.getByTestId('listening-topic-search').fill('lighthouse'); // past the 120th character
  await p.getByTestId(`listening-topic-story-${stories[0]}`).click();
  const card = p.getByTestId('listening-topic-selected');
  await expect(p.getByTestId('listening-topic-remove')).toBeVisible();
  await expect(card).toContainText(/long walk/, { timeout: STEP });
  await shot(pageA, '06-story-picked');
  const change = await boxOf(p.getByTestId('listening-topic-change'));
  const send = await boxOf(p.getByTestId('listening-draft-ask'));
  expect(send.y - (change.y + change.height), 'Change is by the card, Send at the bottom').toBeGreaterThan(40);
  if (await card.count()) expect(change.y - ((await boxOf(card)).y + (await boxOf(card)).height), 'Change directly under the card').toBeLessThanOrEqual(24);

  await ask(pageB).click();
  await optIn(pageB);
  await expect(panelOf(pageB)).toBeHidden(); // D79: the yes only opts in
  await ask(pageB).click();
  await expect(panelOf(pageB).getByTestId('listening-topic-empty')).toHaveText('You have no stories or points yet', { timeout: STEP });
  await expect(panelOf(pageB).getByTestId('listening-topic-search')).toHaveCount(0);
  await row(pageB, 'nothing', 'the choice is open, nothing to list'); // D110
  await shot(pageB, '05-request-with-nothing-to-list');
  await panelOf(pageB).getByTestId('listening-panel-close').click();
  await expect(panelOf(pageB)).toBeHidden();
});

test('D65, D72: you asked and wait; the other person gets one small notice and nothing of theirs moves', async () => {
  const before = await partsAtRest(pageB);
  await panelOf(pageA).getByTestId('listening-draft-ask').click();
  await expect(panelOf(pageA).getByTestId('listening-waiting-cancel')).toBeVisible({ timeout: STEP });
  await row(pageA, 'nothing', 'you asked, waiting');
  // Round 9, D112 (it replaced D67's place for Cancel): one line at the top, "Waiting for … to accept…", with Cancel beside it.
  const [line, cancel, whole] = [await boxOf(panelOf(pageA).getByTestId('listening-pending-waiting')), await boxOf(panelOf(pageA).getByTestId('listening-waiting-cancel')), await boxOf(panelOf(pageA))];
  expect(cancel.y + cancel.height / 2, 'Cancel is beside the line, not under it').toBeLessThan(line.y + line.height + 1);
  expect(cancel.y + cancel.height, 'at the top of the panel').toBeLessThan(whole.y + whole.height / 2);
  await shot(pageA, '07-waiting');

  await expect(notice(pageB)).toBeVisible({ timeout: STEP });
  await expect(notice(pageB)).toContainText('asks you to listen');
  expectNothingMoved(before, await parts(pageB), 'the person asked');
  const closed = await boxOf(notice(pageB));
  expect(closed.width).toBeLessThanOrEqual(321);
  expect(closed.height).toBeLessThanOrEqual(130);
  // Round 7, D92 (it replaced "the ask stays and leads to Accept"): while a request to you waits, Request to listen is not
  // shown and nothing takes its place; Clarify stays.
  await row(pageB, 'nothing', 'someone asks you');
  await shot(pageB, '08a-notice');
  await notice(pageB).getByTestId('request-topic').click();
  await expect(notice(pageB).getByTestId('request-topic-body')).toContainText(/long walk/, { timeout: STEP });
  expect((await boxOf(notice(pageB))).height).toBeLessThanOrEqual(DESKTOP.height / 2 + 1);
  await shot(pageB, '08b-notice-story-open');
  await notice(pageB).getByTestId('request-topic').click();
  await pageB.getByTestId('call-chat').click();
  await expect(panelOf(pageB).getByTestId('call-tab-chat').or(panelOf(pageB).getByText('Meeting chat')).first()).toBeVisible({ timeout: STEP }); // the chat, over the kept choice (D65)
  const panel = await boxOf(panelOf(pageB));
  const beside = await boxOf(notice(pageB));
  expect(beside.x + beside.width, 'left of the panel, never over it').toBeLessThanOrEqual(panel.x + 1);
  expect(Math.abs(beside.y - closed.y)).toBeLessThanOrEqual(1);
  await row(pageB, 'nothing', 'someone asks you, the chat open');
  await shot(pageB, '08c-notice-chat-open');

  // Hide keeps the request; the way back is above the tray; Cancel is still there.
  await panelOf(pageA).getByTestId('round-hide').click();
  await expect(panelOf(pageA)).toBeHidden();
  await row(pageA, 'back', 'waiting, panel hidden');
  await expect(back(pageA)).toHaveText('Back to round · waiting');
  await back(pageA).click();
  await expect(panelOf(pageA).getByTestId('listening-waiting-cancel')).toBeVisible({ timeout: STEP });
});

test('D81: Not now closes the panel by itself, as it was before the request, and a notice at the top right says it once', async () => {
  await notice(pageB).getByTestId('listening-not-now').click();
  await expect(notice(pageB)).toHaveCount(0);
  await expect(pageA.getByTestId('listening-not-now-notice')).toHaveText(/: not now$/, { timeout: STEP });
  await expect(panelOf(pageA)).toBeHidden();
  await expect(pageA.locator('[data-sonner-toast]')).toHaveCount(0);
  await row(pageA, 'ask', 'they said Not now');
  await shot(pageA, '07b-not-now');
  await expect(pageA.getByTestId('listening-not-now-notice')).toHaveCount(0, { timeout: 12_000 }); // round 9, D113: 8 seconds, was 6
});

test('D67, D68, D69: the round, rating needed, answered first, both answered, hidden and back, the chat during it', async () => {
  await askAboutStory();
  await notice(pageB).getByTestId('listening-accept').click({ timeout: STEP });
  const a = panelOf(pageA);
  const b = panelOf(pageB);
  for (const [p, who] of [[pageA, 'speaker'], [pageB, 'listener']] as const) {
    await expect(p.locator(`[data-testid="listening-${who}-rating-card"]:visible`)).toBeVisible({ timeout: STEP });
    await row(p, 'nothing', `rating needed, ${who}`);
  }
  await infoOverActions(pageA, a.getByTestId('listening-round-info'), a.getByRole('button', { name: 'Submit' }), a, 'rating needed');
  const end = await boxOf(a.getByTestId('listening-end-round-button'));
  expect(end.height).toBeGreaterThanOrEqual(40);
  expect(a && (await boxOf(a)).y + (await boxOf(a)).height - (end.y + end.height), 'End round at the bottom edge').toBeLessThanOrEqual(24);
  await shot(pageA, '09-rating-needed');

  // A slider moved and not sent is there after Hide and Back to round (D69).
  await a.getByRole('slider').focus();
  for (let i = 0; i < 2; i += 1) await pageA.keyboard.press('ArrowRight');
  const moved = await a.getByRole('slider').getAttribute('aria-valuenow');
  await a.getByTestId('round-hide').click();
  await expect(a).toBeHidden();
  await row(pageA, 'back', 'round, panel hidden');
  await expect(back(pageA)).toHaveText('Back to round · your rating is needed');
  await shot(pageA, '13-panel-hidden');
  const clarifyAt = await boxOf(clarify(pageA));
  await rate(pageB, 'listener', 3);
  expectSameBox(clarifyAt, await boxOf(clarify(pageA)), 'Clarify when the other person answers');
  await row(pageB, 'nothing', 'you answered first');
  await expect(b.getByTestId('listening-waiting-reveal')).toBeVisible({ timeout: STEP });
  await shot(pageB, '10-answered-first');
  await back(pageA).click();
  await expect(a.getByRole('slider')).toHaveAttribute('aria-valuenow', moved ?? '');

  await a.getByRole('button', { name: 'Submit' }).click();
  await expect(a.getByTestId('listening-shared-understanding')).toContainText('/10', { timeout: STEP });
  await row(pageA, 'nothing', 'both answered');
  await infoOverActions(pageA, a.getByTestId('listening-shared-understanding'), a.getByTestId('listening-live-sliders'), a, 'both answered');
  await shot(pageA, '11-both-answered');

  // The chat during the round: the bar above it, and the press that leads back.
  await pageA.getByTestId('call-chat').click();
  await expect(a.getByTestId('call-return-to-round')).toHaveText(/Listening round · \d+\/10/, { timeout: STEP });
  await row(pageA, 'nothing', 'round, chat open');
  await shot(pageA, '14-chat-during-the-round');
  await a.getByTestId('call-return-to-round').click();
});

test('D68: 10/10 has one filled End round that does not ask', async () => {
  for (const p of [pageA, pageB]) await toTen(p);
  const a = panelOf(pageA);
  await expect(a.getByTestId('listening-good-news')).toBeVisible({ timeout: STEP });
  await row(pageA, 'nothing', '10/10');
  await shot(pageA, '12-ten');
  await a.getByTestId('listening-end-round-main').click();
  await expect(a.getByTestId('listening-end-confirm')).toHaveCount(0);
  for (const p of [pageA, pageB]) await expect(ask(p)).toBeVisible({ timeout: STEP });
  await expect(round(pageB).getByTestId('listening-ended-notice')).toHaveCount(1);
  await expect(pageB.locator('[data-sonner-toast]')).toHaveCount(0);
});

async function finishDrafts() {
  await ok(admin.from('clarify_drafts').update({ state: 'failed', error_code: 'e2e' }).eq('owner_id', B.user.id).in('state', ['queued', 'running']), 'finish drafts');
}

test('D70: Your Mirror lists this call\'s Clarifies, the older ones under "Earlier (2)"; a press goes inside', async () => {
  // A draft's run is answered here (no model); "is Clarify on?" goes to the server.
  await pageB.route('**/functions/v1/clarify-draft', (r) => (r.request().postData()?.includes('draft_id') ? r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }) : r.continue()));
  await pageB.getByTestId('call-transcribe').click();
  await confirmStart(pageB); // D128
  await expect(pageB.getByTestId('call-clarify')).toBeVisible({ timeout: 60_000 });
  const room = await ok<{ id: string }>(admin.from('transcribe_rooms').select('id').eq('conversation_id', conv).is('ended_at', null).single(), 'room');
  const seat = await ok<{ id: string }>(admin.from('transcribe_room_members').select('id').eq('room_id', room.id).eq('profile_id', B.user.id).single(), 'seat');
  await ok(admin.from('transcribe_messages').insert({ room_id: room.id, member_id: seat.id, text: 'I think we should hire before we cut the budget', spoken_at: new Date().toISOString() }), 'line');

  const b = panelOf(pageB);
  await expect(b.getByTestId('call-mirror-tab')).toBeVisible({ timeout: STEP }); // round 9, D114: that press opened Your Mirror
  const earlier = b.getByTestId('mirror-earlier');
  await expect(earlier).toHaveText('Earlier (2)', { timeout: STEP });
  await expect(earlier).toHaveAttribute('aria-expanded', 'false');
  await expect(b.getByTestId('mirror-intro')).toBeVisible();
  await expect(b.getByText(/An older talk/)).toHaveCount(0);
  await row(pageB, 'ask', 'Your Mirror, none in this call');
  await shot(pageB, '15a-mirror-none-yet');

  await pageB.getByTestId('call-clarify').click();
  const frame = b.getByTestId('call-mirror-frame');
  await expect(frame.getByText(/^Recording · up to/)).toBeVisible({ timeout: 30_000 });
  await finishDrafts();
  await row(pageB, 'ask', 'Your Mirror, a thread');
  await shot(pageB, '15b-mirror-thread');
  await b.getByTestId('thread-back').click();
  const list = b.getByTestId('call-mirror-threads');
  await expect(list.locator('[data-testid="message"]')).toHaveCount(1, { timeout: STEP });
  await expect(earlier).toHaveAttribute('aria-expanded', 'false');
  await row(pageB, 'ask', 'Your Mirror, list');
  await shot(pageB, '15c-mirror-list');
  await earlier.click();
  await expect(list.locator('[data-testid="message"]')).toHaveCount(3);
  await shot(pageB, '15d-mirror-earlier-open');
  await earlier.click();
  await expect(list.locator('[data-testid="message"]')).toHaveCount(1);
  await list.getByText(/^Recording · up to/).first().click();
  await expect(frame).toBeVisible({ timeout: STEP });
  await b.getByTestId('thread-back').click();
  await b.getByTestId('call-chat-close').click();
});

test('D70: after a reload during the call the same Clarifies are listed', async () => {
  await pageB.reload();
  await pageB.goto(`/chats/c/${conv}`);
  await pageB.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await expect(pageB.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  await expect(clarify(pageB)).toHaveAttribute('data-testid', 'call-clarify', { timeout: 60_000 });
  if (await panelOf(pageB).isHidden()) await pageB.getByTestId('call-chat').click();
  const b = panelOf(pageB);
  await b.getByTestId('call-tab-mirror').click();
  await expect(b.getByTestId('mirror-earlier')).toHaveText('Earlier (2)', { timeout: STEP });
  const list = b.getByTestId('call-mirror-threads');
  await expect(list.locator('[data-testid="message"]')).toHaveCount(1, { timeout: STEP });
  await expect(list.getByText(/^Recording · up to/)).toBeVisible();
  await b.getByTestId('call-chat-close').click();
  await pageB.getByTestId('chat-call-camera').click();
  await expect.poll(async () => (await cuts(pageA)).length, { timeout: STEP }).toBeGreaterThanOrEqual(1);
});

test('D74, D75: ended by the other person, said once; the Return to call bar keeps its colour', async () => {
  await askAboutStory();
  await notice(pageB).getByTestId('listening-accept').click({ timeout: STEP });
  await rate(pageA, 'speaker', 1);
  await rate(pageB, 'listener', 2);
  const b = panelOf(pageB);
  await expect(b.getByTestId('listening-shared-understanding')).toContainText('/10', { timeout: STEP });
  const clarifyAt = await boxOf(clarify(pageB));
  await panelOf(pageA).getByTestId('listening-end-round-button').click();
  await panelOf(pageA).getByTestId('listening-end-confirm').getByRole('button', { name: 'End round' }).click();
  await expect(b.getByTestId('listening-ended-notice')).toBeVisible({ timeout: STEP });
  await expect(pageB.getByText(/ended the round/)).toHaveCount(1);
  expectSameBox(clarifyAt, await boxOf(clarify(pageB)), 'Clarify when the other person ends the round');
  await expect(b.getByTestId('listening-panel-close')).toBeVisible();
  await row(pageB, 'ask', 'the other person ended it');
  await shot(pageB, '16-ended-by-the-other');
  await b.getByTestId('listening-panel-close').click();

  await pageA.getByTestId('call-minimise').click();
  const bar = pageA.getByTestId('call-bar');
  await expect(bar).toBeVisible({ timeout: STEP });
  const ret = bar.getByTestId('call-bar-return');
  const colour = () => ret.evaluate((e) => getComputedStyle(e).backgroundColor);
  await pageA.mouse.move(2, 400);
  const resting = await colour();
  await shot(pageA, '17-return-to-call-bar');
  await ret.hover();
  await pageA.waitForTimeout(300);
  expect(await colour()).toBe(resting);
  await ret.click();
  await expect(pageA.getByTestId('call-screen')).toBeVisible({ timeout: STEP });
});

test('a phone (D72, D73, D67): the notice over People, the round in its sheet, folded, and Your Mirror', async () => {
  await size(pageB, PHONE);
  await expect(pageB.getByTestId('call-step')).toBeVisible({ timeout: STEP });
  const time = () => expect(pageB.getByTestId('call-screen-status'), 'the time stays in the top bar (D73)').toHaveText(/\d+:\d\d/);
  await time();
  await shot(pageB, '18-phone-call');
  await pageB.getByTestId('call-people').click();
  await expect(pageB.getByTestId('call-people-panel').or(pageB.getByRole('heading', { name: 'People' })).first()).toBeVisible({ timeout: STEP });
  await askAboutStory();
  await expect(notice(pageB)).toBeVisible({ timeout: STEP });
  const n = await boxOf(notice(pageB));
  expect(n.height).toBeLessThanOrEqual(130);
  expect(n.width).toBeGreaterThan(PHONE.width - 24);
  expect(await notice(pageB).getByTestId('listening-accept').evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
  await oneFilled(pageB, 'phone, the notice over People');
  await time();
  await shot(pageB, '19-phone-notice-over-people');
  await size(pageB, { width: 674, height: 370 });
  const sideways = await boxOf(notice(pageB));
  expect(Math.abs(sideways.width - 320)).toBeLessThanOrEqual(1);
  expect(sideways.x + sideways.width).toBeGreaterThan(674 - 24);
  await shot(pageB, '19b-phone-sideways-notice');
  await size(pageB, PHONE);
  await notice(pageB).getByTestId('listening-accept').click();

  const sheet = pageB.getByTestId('next-step');
  await expect(sheet.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: STEP });
  // Round 8, D109 (it replaced the block of its own at the top of the sheet): on a phone it stands in the rating card, once.
  // Round 11, D123: a story is the one line "See the story", without its text.
  await expect(sheet.getByTestId('listening-round-info')).toHaveCount(0);
  await expect(sheet.getByTestId('listening-topic-text').filter({ visible: true })).toHaveCount(0);
  await expect(sheet.getByTestId('listening-topic-line').filter({ visible: true })).toHaveCount(1);
  await expect(sheet.getByTestId('listening-topic-line')).toHaveText(/^(See the story|Show less)$/);
  await infoOverActions(pageB, sheet.getByTestId('listening-listener-rating-card').getByTestId('listening-topic-line'), sheet.getByRole('button', { name: 'Submit' }), sheet, 'phone, rating needed');
  await oneFilled(pageB, 'phone, rating needed');
  await time();
  await shot(pageB, '20-phone-rating-needed');
  await rate(pageA, 'speaker', 1);
  await rate(pageB, 'listener', 2);
  await expect(sheet.getByTestId('listening-shared-understanding')).toContainText('/10', { timeout: STEP });
  await shot(pageB, '21-phone-both-answered');
  await sheet.getByTestId('round-hide').click();
  await expect(pageB.getByTestId('round-unfold')).toBeVisible();
  await time();
  await shot(pageB, '22-phone-folded');
  await pageB.getByTestId('call-chat').click();
  await time();
  const drawer = pageB.getByTestId('call-mobile-drawer');
  await drawer.getByTestId('call-tab-mirror').click();
  await expect(drawer.getByTestId('mirror-clarify')).toBeVisible({ timeout: STEP });
  await oneFilled(pageB, 'phone, Your Mirror');
  await shot(pageB, '23-phone-your-mirror');
  await expect(pageB.getByText(/number is needed/)).toHaveCount(0);
  await drawer.getByTestId('call-chat-close').click();
  await expect(pageB.getByTestId('round-unfold')).toBeVisible(); // closing what covers the round leads back to it
  await pageB.getByTestId('round-unfold').click();
  // D74, D65: the other person ends it while the sheet is on screen: the sheet stays, says so once, and × closes it.
  await panelOf(pageA).getByTestId('listening-end-round-button').click();
  await panelOf(pageA).getByTestId('listening-end-confirm').getByRole('button', { name: 'End round' }).click();
  await expect(sheet.getByTestId('listening-ended-notice')).toBeVisible({ timeout: STEP });
  await expect(pageB.getByText(/ended the round/)).toHaveCount(1);
  await expect(sheet.getByTestId('listening-shared-understanding')).toContainText('/10');
  await expect(sheet.getByTestId('round-hide')).toHaveCount(0);
  await shot(pageB, '23b-phone-ended-by-the-other');
  await sheet.getByTestId('listening-panel-close').click();
  await expect(pageB.getByTestId('call-request-to-listen')).toBeVisible();
  await expect(pageB.getByTestId('listening-round-thread')).toHaveCount(0);
  await size(pageB, DESKTOP);
});

test('D72: during a shared screen the request is the same notice in the same place, and nothing moves', async () => {
  await expect(panelOf(pageA).getByTestId('listening-panel-close')).toHaveCount(0); // A ended the round, so nothing is left open on A's side
  // A drawn picture stands in for the shared screen, so the run never shows this computer's own.
  await pageB.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [1280, 720];
    const g = c.getContext('2d')!;
    let n = 0;
    setInterval(() => { g.fillStyle = '#e2e8f0'; g.fillRect(0, 0, 1280, 720); g.fillStyle = '#0f172a'; g.font = '48px sans-serif'; g.fillText(`Shared screen ${n += 1}`, 80, 120); }, 200);
    navigator.mediaDevices.getDisplayMedia = () => Promise.resolve(c.captureStream(5));
  });
  await pageB.getByTestId('chat-call-share').click();
  await expect(pageA.getByTestId('call-share')).toBeVisible({ timeout: STEP });
  const before = await partsAtRest(pageA);
  await ask(pageB).click();
  await panelOf(pageB).getByTestId('listening-draft-ask').click();
  await expect(notice(pageA)).toBeVisible({ timeout: STEP });
  expectNothingMoved(before, await parts(pageA), 'a request during a shared screen');
  const n = await boxOf(notice(pageA));
  expect(Math.abs(n.width - 320)).toBeLessThanOrEqual(1);
  expect(n.x + n.width).toBeGreaterThan(DESKTOP.width - 24);
  expect(n.height).toBeLessThanOrEqual(130);
  await oneFilled(pageA, 'a request during a shared screen');
  await shot(pageA, '24a-request-during-shared-screen');
  await notice(pageA).getByTestId('listening-not-now').click();
  await expect(notice(pageA)).toHaveCount(0);
  await expect(panelOf(pageB)).toBeHidden({ timeout: STEP }); // D81
  await pageB.getByTestId('chat-call-share').click();
  await expect(pageA.getByTestId('call-share')).toHaveCount(0, { timeout: STEP });
});

test('D72: someone asks and someone else waits to join: one stack, the request first, both answered', async () => {
  await ask(pageB).click();
  await panelOf(pageB).getByTestId('listening-draft-ask').click(); // nothing picked (D63)
  await expect(notice(pageA)).toBeVisible({ timeout: STEP });
  await expect(notice(pageA).getByTestId('request-topic')).toHaveCount(0);
  pageK = await openAs(K, `/m/${code}`);
  await pageK.getByRole('button', { name: 'Ask to join' }).click();
  const popup = pageA.getByTestId('meeting-waiting-popup');
  await expect(popup).toBeVisible({ timeout: STEP });
  const [top, under] = [await boxOf(notice(pageA)), await boxOf(popup)];
  expect(under.y).toBeGreaterThanOrEqual(top.y + top.height);
  expect(Math.abs(under.x + under.width - (top.x + top.width))).toBeLessThanOrEqual(1);
  await oneFilled(pageA, 'a request and a knock');
  await shot(pageA, '24-request-and-knock');
  await popup.getByRole('button', { name: 'Admit' }).click();
  await expect(popup).toHaveCount(0, { timeout: STEP });
  await notice(pageA).getByTestId('listening-not-now').click();
  await expect(notice(pageA)).toHaveCount(0);
  await expect(panelOf(pageB)).toBeHidden({ timeout: STEP }); // D81
  expect(crashes).toEqual([]);
});
