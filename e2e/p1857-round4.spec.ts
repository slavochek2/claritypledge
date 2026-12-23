/**
 * @file p1857-round4.spec.ts
 * @description P1857 round 4 (founder's look, 2026-12-18) in a real group call on TEST, three signed-in people at
 * desktops. D47 ("Review principle"), D55 (the request is made and waits in the panel), D56 (the other person's request
 * stands over the panel, nothing under it moves, no role card before the yes), D51 (the same role cards on all three
 * screens), D53 (End round alone at the panel's bottom edge) and D57 (Your Mirror holds the Mirror chat and keeps the
 * open thread). No model runs: the Clarify run is answered here, and the spoken line is written to the room.
 * Screenshots go to test-results/p1857-round4-shots (git-ignored) for the visual check.
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round4.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { purgeChatFor, signIn, RUN } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1857-round4-shots';
const DESKTOP = { width: 1280, height: 800 };
const STEP = 20_000;

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  actionTimeout: 20_000,
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 300_000 });

let A: TestUser;
let B: TestUser;
let C: TestUser;
let org: TestOrganization | undefined;
let group = '';
let pageA: Page;
let pageB: Page;
let pageC: Page;
let browserRef: Browser;
const contexts: BrowserContext[] = [];
const crashes: string[] = [];

const screen = (p: Page) => p.getByTestId('call-screen');
const ask = (p: Page) => p.getByTestId('call-request-to-listen');
const panelOf = (p: Page) => p.getByTestId('call-chat-panel');
// Round 5, D72: a request to you is one small notice at the top right of the stage (was the round card).
const requestCard = (p: Page) => p.getByTestId('listening-request-notice');

async function openAs(user: TestUser, path: string): Promise<Page> {
  const context = await browserRef.newContext({ viewport: DESKTOP });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => crashes.push(e.message.slice(0, 200)));
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

let shotNo = 0;
async function shot(page: Page, name: string) {
  shotNo += 1;
  await page.waitForTimeout(400); // let colour transitions (150 ms) settle so the picture shows the resting state
  await page.screenshot({ path: `${SHOTS}/${String(shotNo).padStart(2, '0')}-${name}.png` });
}

type Boxes = Record<string, [number, number, number, number]>;

/** D39: the bounding boxes of the stage, every picture, the tray, the pair and the open panel. */
async function boxes(page: Page): Promise<Boxes> {
  return page.evaluate(() => {
    const out: Record<string, [number, number, number, number]> = {};
    const ids = ['call-stage-viewport', 'call-controls-bar', 'call-duo', 'call-chat-panel', 'call-people-panel'];
    for (const id of ids) {
      document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`).forEach((el, i) => {
        if (el.offsetParent === null) return;
        const r = el.getBoundingClientRect();
        out[`${id}#${i}`] = [r.x, r.y, r.width, r.height];
      });
    }
    document.querySelectorAll<HTMLElement>('[data-testid="call-tile"]').forEach((el) => {
      if (el.offsetParent === null) return;
      const r = el.getBoundingClientRect();
      out[`call-tile:${el.dataset.identity ?? el.getAttribute('data-identity') ?? '?'}`] = [r.x, r.y, r.width, r.height];
    });
    return out;
  });
}

function expectSame(before: Boxes, after: Boxes, when: string) {
  expect(Object.keys(after).sort(), `${when}: the same parts on screen`).toEqual(Object.keys(before).sort());
  for (const [k, b] of Object.entries(before)) {
    const a = after[k];
    for (let i = 0; i < 4; i += 1) expect(Math.abs(a[i] - b[i]), `${when}: ${k} moved (${b} -> ${a})`).toBeLessThanOrEqual(1);
  }
}

/** At most one filled button in view (D19): a filled blue button is bg-blue-600 or the default Button. "In view" means
 *  on top at its own centre: the chat page under the full-screen call has its own buttons, which nobody can see. */
async function filledButtons(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, a[role="button"]')]
    .filter((b) => {
      if (b.offsetParent === null || getComputedStyle(b).backgroundColor !== 'rgb(37, 99, 235)') return false;
      const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top !== null && (top === b || b.contains(top));
    })
    .map((b) => (b.dataset.testid ?? b.innerText).slice(0, 40)));
}

/** A chosen name under "Who should listen?" is a choice, not an action (D19 counts actions). */
async function atMostOneAction(page: Page) {
  const filled = (await filledButtons(page)).filter((id) => !id.startsWith('listening-partner-chip-'));
  expect(filled.length, `at most one filled button (D19): ${filled.join(', ')}`).toBeLessThanOrEqual(1);
}

/** The same box each time, within a pixel. */
const boxOf = async (p: Page, id: string) => (await p.locator(`[data-testid="${id}"]:visible`).first().boundingBox())!;

async function optIn(p: Page) {
  await expect(p.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  await p.getByTestId('principle-opt-in-yes').click();
}

/** Picks the listener, leaves the optional topic empty (D63), and sends. */
async function send(p: Page, to: TestUser) {
  await ask(p).click();
  const panel = panelOf(p);
  await expect(panel.getByTestId('listening-draft-panel')).toBeVisible({ timeout: STEP });
  await panel.getByTestId(`listening-partner-chip-${to.user.id}`).click();
  await expect(panel.getByText('What about? (optional)')).toBeVisible(); // D63: no "Nothing specific" row; Send works with nothing picked
  await panel.getByTestId('listening-draft-ask').click();
  await expect(panel.getByTestId('listening-waiting-cancel')).toBeVisible({ timeout: STEP });
}

async function giveNumber(page: Page, who: 'speaker' | 'listener', presses: number) {
  const card = page.getByTestId(`listening-${who}-rating-card`);
  await expect(card).toBeVisible({ timeout: STEP });
  await card.getByRole('slider').focus();
  for (let i = 0; i < presses; i += 1) await page.keyboard.press('ArrowRight');
  await card.getByRole('button', { name: 'Submit' }).click();
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1857-round4: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B, C] = await Promise.all(['Ada', 'Ben', 'Cy'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  org = await createTestOrganization({ name: `P1857 r4 org ${RUN}` });
  for (const u of [A, B, C]) await createTestMembership(org.id, u.user.id);
  await (await signIn(A)).client.rpc('get_my_chats'); // makes the organisation's group chat
  const { data: g } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org.id).single();
  if (!g) throw new Error('group chat not created');
  group = (g as { id: string }).id;
  const { error } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', group);
  if (error) throw new Error(`switch on: ${error.message}`);
  const { error: e2 } = await supabaseAdmin.from('chat_call_allow').insert([A, B, C].map((u) => ({ user_id: u.user.id })));
  if (e2) throw new Error(`allow: ${e2.message}`);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B, C].filter(Boolean).map((u) => u.user.id);
  const failures: string[] = [];
  const step = async (name: string, run: () => PromiseLike<unknown>) => {
    try {
      const r = (await run()) as { error?: { message: string } | null } | undefined;
      if (r?.error) failures.push(`${name}: ${r.error.message}`);
    } catch (e) { failures.push(`${name}: ${(e as Error).message}`); }
  };
  if (group) {
    await step('end calls', () => supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', group).is('ended_at', null));
    await step('calls', () => supabaseAdmin.from('chat_calls').delete().eq('conversation_id', group));
    await step('rooms', () => supabaseAdmin.from('transcribe_rooms').delete().eq('conversation_id', group));
  }
  if (ids.length) {
    await step('allow', () => supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
    await step('drafts', () => supabaseAdmin.from('clarify_drafts').delete().in('owner_id', ids));
    await step('sessions', () => supabaseAdmin.from('clarity_sessions').delete().in('creator_profile_id', ids));
    await step('chats', () => purgeChatFor(ids, group ? [group] : []));
  }
  if (org) {
    const { id } = org;
    await step('org chat', () => supabaseAdmin.from('chat_conversations').delete().eq('org_id', id));
    await step('org', () => supabaseAdmin.from('organization').delete().eq('id', id));
  }
  for (const id of ids) await step('user', () => deleteTestUser(id));
  if (failures.length) throw new Error(`p1857-round4 cleanup failed: ${failures.join('; ')}`);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of contexts.entries()) {
    for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/failed-page-${i}.png` }).catch(() => undefined);
  }
});

test('smoke: three people at desktops in one call', async () => {
  pageA = await openAs(A, `/chats/c/${group}`);
  pageB = await openAs(B, `/chats/c/${group}`);
  pageC = await openAs(C, `/chats/c/${group}`);
  for (const p of [pageA, pageB, pageC]) {
    await p.getByTestId('chat-call-control').click({ timeout: 60_000 });
    await expect(screen(p)).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
  }
  for (const p of [pageA, pageB, pageC]) await expect(p.getByTestId('call-tile')).toHaveCount(3, { timeout: 60_000 });
  expect(crashes).toEqual([]);
});

test('D79, D55: "Review principle" opens the principle and the yes opens nothing; the ask opens the choice in the panel; Cancel puts the closed panel back', async () => {
  await expect(ask(pageB)).toHaveText('Review principle', { timeout: STEP });
  await ask(pageB).click();
  await expect(pageB.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  await expect(pageB.getByTestId('principle-opt-in-yes')).toHaveText('Opt in');
  await pageB.getByTestId('principle-opt-in-yes').click();
  const panel = panelOf(pageB);
  await expect(ask(pageB)).toHaveText('Request to listen', { timeout: STEP });
  await expect(panel).toBeHidden();
  await ask(pageB).click();
  await expect(panel.getByTestId('listening-draft-panel')).toBeVisible({ timeout: STEP });
  await expect(panel.getByTestId('listening-topic-choice')).toHaveCount(0); // a group: first who
  await panel.getByTestId(`listening-partner-chip-${A.user.id}`).click();
  await expect(panel.getByText('What about? (optional)')).toBeVisible(); // D63
  await expect(panel.getByTestId('listening-topic-none')).toHaveCount(0);
  await atMostOneAction(pageB);
  await shot(pageB, 'request-panel');
  const before = await boxes(pageB);
  await panel.getByTestId('listening-draft-ask').click();
  await expect(panel.getByTestId('listening-waiting-cancel')).toBeVisible({ timeout: STEP });
  expectSame(before, await boxes(pageB), 'the asker, once sent');
  await expect(pageB.getByTestId('tile-role-card')).toHaveCount(0);
  await shot(pageB, 'request-waiting');

  // D65, D69: no Back. Hide closes the panel and leaves "Back to round · waiting" above the tray; the Chat button shows
  // the chat with the bar; both lead back to Cancel.
  await expect(panel.getByTestId('listening-panel-chat')).toHaveCount(0);
  await panel.getByTestId('round-hide').click();
  await expect(panel).toBeHidden();
  await expect(pageB.getByTestId('call-round-return')).toHaveText('Back to round · waiting');
  await pageB.getByTestId('call-chat').click();
  await expect(panel.getByTestId('call-return-to-round')).toHaveText(/Listening round · waiting/, { timeout: STEP });
  await panel.getByTestId('call-chat-close').click();
  await expect(panel).toBeHidden();
  await pageB.getByTestId('call-round-return').click();
  await expect(panel.getByTestId('listening-waiting-cancel')).toBeVisible({ timeout: STEP });
  await expect(requestCard(pageA)).toBeVisible({ timeout: STEP });
  await panel.getByTestId('listening-waiting-cancel').click();
  await expect(requestCard(pageA)).toHaveCount(0, { timeout: STEP });
  await expect(ask(pageB)).toBeVisible({ timeout: STEP });
  await expect(panel.getByTestId('listening-waiting-cancel')).toHaveCount(0);
});

test('D56, D72: the request is a notice left of the open panel and over no picture; nothing under it moves, and its tabs stay usable', async () => {
  await pageA.getByTestId('call-chat').click();
  const panel = panelOf(pageA);
  await panel.getByTestId('composer').getByRole('textbox').fill('half a thought');
  const before = await boxes(pageA);
  const watcher = await boxes(pageC);
  await send(pageB, A);
  await expect(requestCard(pageA).getByTestId('listening-accept')).toBeVisible({ timeout: STEP });
  expectSame(before, await boxes(pageA), 'the person asked');
  expectSame(watcher, await boxes(pageC), 'the third person');
  for (const p of [pageA, pageB, pageC]) await expect(p.getByTestId('tile-role-card')).toHaveCount(0);
  const card = (await requestCard(pageA).boundingBox())!;
  const p = (await panel.boundingBox())!;
  // D72 (was: over the panel): left of the open panel, never over it, at the top.
  expect(card.x + card.width, 'left of the panel').toBeLessThanOrEqual(p.x + 1);
  expect(card.width).toBeLessThanOrEqual(321);
  await expect(panel.getByTestId('composer').getByRole('textbox')).toHaveText(/half a thought/);
  await atMostOneAction(pageA);
  await shot(pageA, 'request-over-chat');

  await pageA.getByTestId('call-chat-close').click();
  await expect(panel).toBeHidden();
  await expect(requestCard(pageA)).toBeVisible();
  // D72: it stands at the top right of the stage, which is wider now that the panel is closed; same height, same width.
  const wider = (await requestCard(pageA).boundingBox())!;
  expect(wider.x + wider.width).toBeGreaterThanOrEqual(card.x + card.width - 1);
  expect(Math.abs(wider.y - card.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(wider.width - card.width)).toBeLessThanOrEqual(1);
  await shot(pageA, 'request-panel-closed');

  // Not now: gone, and nothing else on the screen of the person asked; the asker's panel closes by itself (D81).
  await requestCard(pageA).getByTestId('listening-not-now').click();
  await expect(requestCard(pageA)).toHaveCount(0, { timeout: STEP });
  await expect(panelOf(pageA)).toBeHidden();
  await expect(panelOf(pageB)).toBeHidden({ timeout: STEP });
  await expect(pageB.getByTestId('listening-not-now-notice')).toBeVisible();
});

test('D55: a reload while you wait opens the panel on it; the yes leaves a chat being read and opens nothing', async () => {
  await send(pageB, A);
  // A reload ends this page's part in the call; back in it, the panel opens on the waiting request by itself.
  await pageB.reload();
  await pageB.goto(`/chats/c/${group}`);
  await expect(pageB.getByTestId('chat-call-control')).toBeVisible({ timeout: 60_000 }).catch(async (e: unknown) => {
    await shot(pageB, 'reload-no-call-button'); // the report shows Ada's page, not this one
    throw e;
  });
  await pageB.getByTestId('chat-call-control').click();
  await expect(screen(pageB)).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
  await expect(panelOf(pageB).getByTestId('listening-waiting-cancel')).toBeVisible({ timeout: STEP });
  // D65: no Back; Hide, then the Chat button, shows the chat.
  await panelOf(pageB).getByTestId('round-hide').click();
  await pageB.getByTestId('call-chat').click();
  await panelOf(pageB).getByTestId('composer').getByRole('textbox').fill('still typing');
  await requestCard(pageA).getByTestId('listening-accept').click({ timeout: STEP });
  await expect(pageA.getByTestId('principle-opt-in-yes')).toHaveText('Opt in and listen', { timeout: STEP });
  await optIn(pageA);
  await expect(panelOf(pageA).getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  await expect(panelOf(pageB).getByTestId('call-return-to-round')).toHaveText(/your rating is needed/, { timeout: STEP }); // D73
  await expect(panelOf(pageB).getByTestId('composer').getByRole('textbox')).toHaveText(/still typing/);
  await panelOf(pageB).getByTestId('call-return-to-round').click();
});

test('D51, D53: the same two cards on all three screens; End round alone at the bottom edge in every state', async () => {
  const cards = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="call-tile"] [data-testid^="role-card-"]')]
    .filter((e) => /^role-card-(speaker|listener)$/.test(e.dataset.testid ?? '') && e.offsetParent !== null)
    .map((e) => ({ role: e.dataset.testid, colour: getComputedStyle(e).backgroundColor, text: getComputedStyle(e).color, words: e.textContent })).sort((x, y) => String(x.role).localeCompare(String(y.role))));
  await expect.poll(async () => (await cards(pageC)).length, { timeout: STEP }).toBe(2);
  const [a, b, c] = [await cards(pageA), await cards(pageB), await cards(pageC)];
  expect(a).toHaveLength(2);
  expect(b).toEqual(a);
  expect(c).toEqual(a);
  for (const p of [pageA, pageB, pageC]) await expect(p.getByText(/I am|Your job/)).toHaveCount(0);
  // Round 7, D100 (it replaced "two others' round moves nothing on the third person's desktop"): every window lays the
  // round out alike, so the third person's desktop has the pair large on top too.
  await expect(pageC.getByTestId('meeting-pinned-tile')).toHaveCount(2);
  for (const [n, p] of [['listener', pageA], ['speaker', pageB], ['watcher', pageC]] as const) await shot(p, `cards-${n}`);

  // D68: End round is small grey text at the bottom edge, in the same place in every state before 10/10; at 10/10 it is the
  // filled button in the same bottom edge (it is a different size, so only its bottom edge is compared).
  const end = await boxOf(pageB, 'listening-end-round-button');
  const same = async (p: Page, id: string, when: string) => {
    const now = await boxOf(p, id);
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(now[k] - end[k]), `End round, ${when}: ${k}`).toBeLessThanOrEqual(1);
  };
  await giveNumber(pageB, 'speaker', 1);
  await expect(pageB.getByTestId('listening-answered-hidden')).toBeVisible({ timeout: STEP });
  await same(pageB, 'listening-end-round-button', 'answered, waiting');
  await giveNumber(pageA, 'listener', 2);
  await expect(pageB.getByTestId('listening-shared-understanding')).toContainText('6/10', { timeout: STEP });
  await same(pageB, 'listening-end-round-button', 'sliders');
  await shot(pageB, 'round-sliders');
  for (const p of [pageA, pageB]) {
    await p.getByTestId('listening-live-sliders').getByRole('slider').focus();
    for (let i = 0; i < 10; i += 1) await p.keyboard.press('ArrowRight');
  }
  await expect(pageB.getByTestId('listening-good-news')).toBeVisible({ timeout: STEP });
  const main = await boxOf(pageB, 'listening-end-round-main');
  expect(Math.abs(main.y + main.height - (end.y + end.height)), 'End round at 10/10: the same bottom edge, within the footer padding (D68)').toBeLessThanOrEqual(16);
  expect(main.width, 'D68: filled and full width at 10/10').toBeGreaterThan(end.width);
  await atMostOneAction(pageB);
  await shot(pageB, 'round-ten');
  await pageB.getByTestId('listening-end-round-main').click();
  await expect(pageB.getByTestId('listening-end-confirm')).toHaveCount(0);
  for (const p of [pageA, pageB, pageC]) await expect(ask(p)).toBeVisible({ timeout: STEP });
  expect(crashes).toEqual([]);
});

/** Transcription on from the call, then one spoken line, so Clarify has something to read. */
async function startTranscribing(page: Page, user: TestUser) {
  await page.getByTestId('call-transcribe').click();
  await confirmStart(page); // D128
  await expect(page.getByTestId('call-clarify')).toBeVisible({ timeout: 60_000 });
  const room = await supabaseAdmin.from('transcribe_rooms').select('id').eq('conversation_id', group).is('ended_at', null).single();
  if (room.error) throw new Error(`room: ${room.error.message}`);
  const seat = await supabaseAdmin.from('transcribe_room_members').select('id').eq('room_id', room.data.id).eq('profile_id', user.user.id).single();
  if (seat.error) throw new Error(`seat: ${seat.error.message}`);
  const line = await supabaseAdmin.from('transcribe_messages').insert({ room_id: room.data.id, member_id: seat.data.id, text: 'I think we should hire before we cut the budget', spoken_at: new Date().toISOString() });
  if (line.error) throw new Error(`line: ${line.error.message}`);
}

test('D57: two Clarifies are two threads in Your Mirror; the open one and its typed text stay through the tabs, People and ×', async () => {
  await pageC.route('**/functions/v1/clarify-draft', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  const finishDrafts = async () => {
    const { error } = await supabaseAdmin.from('clarify_drafts').update({ state: 'failed', error_code: 'e2e' }).eq('owner_id', C.user.id).in('state', ['queued', 'running']);
    if (error) throw new Error(`finish drafts: ${error.message}`);
  };
  await startTranscribing(pageC, C);
  const panel = panelOf(pageC);
  const frame = panel.getByTestId('call-mirror-frame');
  const openRoot = () => new URL(pageC.url()).searchParams.get('clarify');
  await pageC.getByTestId('call-clarify').click();
  await expect(frame.getByText(/^Recording · up to/)).toBeVisible({ timeout: 30_000 });
  const first = openRoot();
  expect(first).toBeTruthy();
  await expect(panel.getByText('Only you see this')).toHaveCount(1);
  await expect(panel.getByTestId('thread-back')).toHaveCount(1);
  await expect(panel.getByTestId('mirror-clarify')).toHaveCount(0); // the one above the tray is on screen
  await shot(pageC, 'mirror-first-clarify');
  await finishDrafts();

  // A second one, about a message in the meeting chat.
  await panel.getByTestId('call-tab-chat').click();
  const box = panel.locator('[data-testid="composer"]:visible').getByRole('textbox');
  await box.fill('We should move the launch to spring');
  await box.press('Enter');
  const row = panel.locator('[data-testid="message"]:visible').filter({ hasText: 'move the launch' });
  await expect(row).toBeVisible({ timeout: STEP });
  await row.hover();
  await row.getByRole('button', { name: /Clarify/ }).first().click();
  await expect.poll(openRoot, { timeout: STEP }).not.toBe(first);
  await expect(frame.getByText(/move the launch/).first()).toBeVisible({ timeout: 30_000 });
  await finishDrafts();

  const typed = frame.getByTestId('composer').getByRole('textbox');
  await typed.fill('shorter please');
  const stays = async (when: string) => {
    await expect(frame.getByText(/move the launch/).first(), when).toBeVisible({ timeout: STEP });
    await expect(typed, when).toHaveText(/shorter please/);
  };
  await panel.getByTestId('call-tab-chat').click();
  await expect(frame).toBeHidden();
  await panel.getByTestId('call-tab-mirror').click();
  await stays('after the other tab');
  await pageC.getByTestId('call-people').click();
  await expect(pageC.getByTestId('call-people-panel')).toBeVisible();
  await pageC.getByTestId('call-people-panel').getByRole('button', { name: /close/i }).click();
  await stays('after People');
  await panel.getByTestId('call-chat-close').click();
  await expect(panel).toBeHidden();
  await pageC.getByTestId('call-chat').click();
  await stays('after closing the panel');

  // One way back, to the list with both threads and nothing to write in.
  await panel.getByTestId('thread-back').click();
  const list = panel.getByTestId('call-mirror-threads');
  await expect(list.locator('[data-testid="message"]')).toHaveCount(2, { timeout: STEP });
  await expect(panel.getByTestId('call-mirror-tab').getByRole('textbox')).toHaveCount(0);
  // D70: this call has two Clarifies, so the list shows them and the explaining sentence is gone; nothing older exists for this person.
  await expect(panel.getByTestId('mirror-intro')).toHaveCount(0);
  await expect(panel.getByTestId('mirror-earlier')).toHaveCount(0);
  await atMostOneAction(pageC);
  await shot(pageC, 'mirror-list');
  expect(crashes).toEqual([]);
});

test('the call ends for all three, and nothing crashed', async () => {
  for (const p of [pageA, pageB, pageC]) await p.getByTestId('chat-call-leave').click();
  expect(crashes).toEqual([]);
});
