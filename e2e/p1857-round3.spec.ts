/**
 * @file p1857-round3.spec.ts
 * @description P1857 round 3 (founder's look, 2026-12-17) in a real call on TEST, two signed-in people at desktops.
 * The rule above round 3: on a desktop nothing on your screen moves, resizes or closes because of someone else's press.
 * D40 (the opt-in words), D39 (the other person's request floats at the top right with no box moving, over each panel
 * view), D42 (End round at the panel's bottom edge), D43 (only your own press closes your panel when a round ends) and
 * D46 (× in the point-or-story choice keeps it; Back cancels it). Screenshots go to test-results/p1857-round3-shots
 * (git-ignored) for the visual check. A group round between two others needs a third person: the gate fixture covers it.
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round3.spec.ts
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
const SHOTS = 'test-results/p1857-round3-shots';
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
let org: TestOrganization | undefined;
let dm = '';
let pageA: Page;
let pageB: Page;
let browserRef: Browser;
const contexts: BrowserContext[] = [];
const crashes: string[] = [];

const screen = (p: Page) => p.getByTestId('call-screen');
const ask = (p: Page) => p.getByTestId('call-request-to-listen');
const panelOf = (p: Page) => p.getByTestId('call-chat-panel');
const visible = (p: Page, id: string) => p.locator(`[data-testid="${id}"]:visible`).first();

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

async function atMostOneFilled(page: Page) {
  const filled = await filledButtons(page);
  expect(filled.length, `at most one filled button (D19): ${filled.join(', ')}`).toBeLessThanOrEqual(1);
}

/** B asks A; the floating card waits on A's screen. B has already opted in. P1857 D55: B chooses and sends in the side panel. */
async function bAsks() {
  await ask(pageB).click();
  await visible(pageB, 'listening-draft-ask').click({ timeout: STEP });
  await expect(visible(pageB, 'listening-waiting-cancel')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('listening-accept')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('listening-request-notice')).toBeVisible(); // D72: the notice replaced the floating round card
}

/** Only once the request has reached A: a withdrawal still on its way would otherwise land in the next step. */
async function bWithdraws() {
  await expect(pageA.getByTestId('listening-accept')).toBeVisible({ timeout: STEP });
  await visible(pageB, 'listening-waiting-cancel').click();
  await expect(pageB.locator('[data-testid="listening-waiting-cancel"]:visible')).toHaveCount(0, { timeout: STEP });
  await expect(pageA.getByTestId('listening-accept')).toHaveCount(0, { timeout: STEP });
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1857-round3: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B] = await Promise.all(['Ada', 'Ben'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  org = await createTestOrganization({ name: `P1857 r3 org ${RUN}` });
  for (const u of [A, B]) await createTestMembership(org.id, u.user.id);
  const sa = await signIn(A);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  dm = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', dm);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([A, B].map((u) => ({ user_id: u.user.id })));
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (dm) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', dm).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', dm);
    await supabaseAdmin.from('chat_conversations').delete().eq('id', dm);
  }
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const id of ids) await deleteTestUser(id).catch(() => undefined);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of contexts.entries()) {
    for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/failed-page-${i}.png` }).catch(() => undefined);
  }
});

test('smoke: two people at desktops in one call', async () => {
  pageA = await openAs(A, `/chats/c/${dm}`);
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 60_000 });
  await pageA.getByTestId('chat-call-control').click();
  pageB = await openAs(B, '/chats');
  await expect(pageB.getByTestId('incoming-call')).toBeVisible({ timeout: 45_000 });
  await pageB.getByTestId('incoming-accept').click();
  for (const p of [pageA, pageB]) {
    await expect(screen(p)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
    await expect(p.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
  }
  expect(crashes).toEqual([]);
});

test('D40: "Undecided", then "Opted out" after an Opt out, then "Opted in"; the ask reads "Review principle" (D47) and opens it', async () => {
  const otherOnA = pageA.getByTestId('call-tile').filter({ hasText: 'Ben' }).getByTestId('tile-opt-in-word');
  await expect(otherOnA).toHaveText('Undecided', { timeout: STEP });
  await expect(pageA.getByTestId('call-tile').filter({ hasText: 'Ada' }).getByTestId('tile-review-principle')).toHaveText('Undecided');
  await expect(ask(pageA)).toHaveText('Review principle');
  await shot(pageA, 'desktop-d40-undecided');

  // Ben opts out from his own word.
  await pageB.getByTestId('call-tile').filter({ hasText: 'Ben' }).getByTestId('tile-review-principle').click();
  await expect(pageB.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  await pageB.getByTestId('principle-opt-in-no').click();
  await expect(pageB.getByTestId('in-call-principle-overlay')).toHaveCount(0, { timeout: STEP });
  await expect(otherOnA).toHaveText('Opted out', { timeout: STEP });
  await shot(pageA, 'desktop-d40-opted-out');

  // Ada's press opens the principle. The yes only opts in (D79), so it reads "Opt in"; Escape leaves it
  // undecided.
  await ask(pageA).click();
  await expect(pageA.getByTestId('principle-opt-in-yes')).toHaveText('Opt in', { timeout: STEP });
  await shot(pageA, 'desktop-d47-review-principle');
  await pageA.keyboard.press('Escape');
  await expect(pageA.getByTestId('in-call-principle-overlay')).toHaveCount(0);

  // Ben opts in through his own ask, and withdraws: Ada now sees "Opted in".
  await ask(pageB).click();
  await expect(pageB.getByTestId('principle-opt-in-yes')).toHaveText('Opt in', { timeout: STEP });
  await pageB.getByTestId('principle-opt-in-yes').click();
  await expect(pageB.getByTestId('in-call-principle-overlay')).toHaveCount(0);
  await ask(pageB).click(); // D79: the yes only opts in
  await visible(pageB, 'listening-draft-ask').click({ timeout: STEP });
  await expect(visible(pageB, 'listening-waiting-cancel')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('call-tile').filter({ hasText: 'Ben' }).getByTestId('tile-opted-in')).toHaveText(/Opted in/, { timeout: STEP });
  await bWithdraws();
});

test('D39, D40: the request floats at the top right with the panel closed; no box moves; not opted in, "Review principle" opens the principle of the Accept', async () => {
  await expect(panelOf(pageA)).toBeHidden();
  const before = await boxes(pageA);
  await bAsks();
  const card = (await pageA.getByTestId('listening-request-notice').boundingBox())!; // D72
  expect(card.x + card.width).toBeGreaterThan(DESKTOP.width - 40);
  expect(card.y).toBeLessThan(DESKTOP.height / 3);
  expectSame(before, await boxes(pageA), 'panel closed, request waiting');
  await shot(pageA, 'desktop-d39-float-closed');
  await atMostOneFilled(pageA);
  // Nothing on screen moves for someone else's press: once it shows, the card stays put (sampled for 3 s).
  const seen = await pageA.evaluate(async () => {
    const counts: number[] = [];
    const notes: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      const n = document.querySelectorAll('[data-testid="listening-request-notice"] [data-testid="listening-accept"]').length;
      counts.push(n);
      if (n !== 1) {
        const steps = [...document.querySelectorAll<HTMLElement>('[data-testid="next-step"]')].map((e) => `${e.dataset.step}/${e.dataset.roundState}/${'floating' in e.dataset}/${e.className.includes('hidden')}`);
        const card = document.querySelector('[data-testid="next-step"]');
        notes.push(`${i}: steps=${steps.join(',')} ask=${document.querySelector('[data-testid="call-request-to-listen"]')?.textContent} accept=${document.querySelectorAll('[data-testid="listening-accept"]').length} card=${(card?.textContent ?? 'none').slice(0, 160)}`);
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return { counts, notes };
  });
  expect(seen.counts.filter((n) => n !== 1), `the floating card blinked: ${seen.counts.join('')} ${seen.notes.join(' | ')}`).toEqual([]);
  // Round 3 review (GLM, Opus): Ada has not opted in, so her button says "Review principle"; it opens the principle of the Accept
  // ("Opt in and listen", D23) rather than only moving the focus. Escape leaves her undecided. Opted in, it focuses
  // Accept (the D43 test below).
  await expect(ask(pageA)).toHaveText('Review principle');
  await ask(pageA).click();
  await expect(pageA.getByTestId('principle-opt-in-yes')).toHaveText('Opt in and listen', { timeout: STEP });
  await pageA.keyboard.press('Escape');
  await expect(pageA.getByTestId('in-call-principle-overlay')).toHaveCount(0);
  await bWithdraws();
  expectSame(before, await boxes(pageA), 'panel closed, after the withdrawal');
});

test('D39: over the chat with typed text, the request floats; Not now leaves the panel and the text as they were', async () => {
  await pageA.getByTestId('call-chat').click();
  const panel = panelOf(pageA);
  await expect(panel.getByTestId('composer')).toBeVisible({ timeout: STEP });
  const box = panel.getByTestId('composer').locator('textarea').first();
  await box.fill('half a thought');
  const before = await boxes(pageA);
  await bAsks();
  expectSame(before, await boxes(pageA), 'chat open, request waiting');
  // D72 (round 5, reverses D56): the notice stands left of the open panel, never over it.
  const card = (await pageA.getByTestId('listening-request-notice').boundingBox())!;
  const side = (await panel.boundingBox())!;
  expect(card.x + card.width, 'the request notice ends left of the side panel').toBeLessThanOrEqual(side.x + 1);
  await expect(box).toHaveValue('half a thought');
  await shot(pageA, 'desktop-d39-float-chat');
  await atMostOneFilled(pageA);
  await pageA.getByTestId('listening-not-now').click();
  await expect(pageA.getByTestId('listening-accept')).toHaveCount(0, { timeout: STEP });
  await expect(panel.getByTestId('composer')).toBeVisible();
  await expect(box).toHaveValue('half a thought');
  expectSame(before, await boxes(pageA), 'chat open, after Not now');
  await box.fill('');
});

test('D39: over Your Mirror and over People, the request floats and no box moves', async () => {
  const panel = panelOf(pageA);
  await panel.getByTestId('call-tab-mirror').click();
  let before = await boxes(pageA);
  await bAsks();
  expectSame(before, await boxes(pageA), 'Your Mirror, request waiting');
  await shot(pageA, 'desktop-d39-float-mirror');
  await bWithdraws();
  expectSame(before, await boxes(pageA), 'Your Mirror, after the withdrawal');
  await panel.getByTestId('call-tab-chat').click();

  await pageA.getByTestId('call-people').first().click();
  await expect(pageA.getByTestId('call-people-panel')).toBeVisible({ timeout: STEP });
  before = await boxes(pageA);
  await bAsks();
  expectSame(before, await boxes(pageA), 'People, request waiting');
  await shot(pageA, 'desktop-d39-float-people');
  await bWithdraws();
  expectSame(before, await boxes(pageA), 'People, after the withdrawal');
  await pageA.getByTestId('call-people-close').click();
  await expect(pageA.getByTestId('call-people-panel')).toHaveCount(0);
});

test('D39, D42, D43: Accept opens the round in the panel, End round at its bottom edge; Ben\'s End round leaves Ada\'s panel on the ended round', async () => {
  await bAsks();
  await pageA.getByTestId('listening-accept').click();
  await expect(pageA.getByTestId('principle-opt-in-yes')).toHaveText('Opt in and listen', { timeout: STEP });
  await pageA.getByTestId('principle-opt-in-yes').click();
  const panel = panelOf(pageA);
  await expect(panel.getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });

  // D42: End round in the footer, the panel's last part, full width; the header has Hide, not Back (D65).
  const footer = panel.getByTestId('listening-round-footer');
  await expect(footer.getByTestId('listening-end-round-button')).toBeVisible();
  const p = (await panel.boundingBox())!;
  const f = (await footer.boundingBox())!;
  expect(Math.abs(p.y + p.height - (f.y + f.height))).toBeLessThanOrEqual(2);
  await expect(panel.getByTestId('listening-panel-chat')).toHaveCount(0); // D65: no Back
  await expect(panel.getByTestId('round-hide')).toHaveAccessibleName('Hide');
  await shot(pageA, 'desktop-d42-round-panel');
  await atMostOneFilled(pageA);

  // Both give their number, so the round has a result and keeps its line in the chat (an earlier end is a cancel).
  for (const pg of [pageA, pageB]) {
    await expect(panelOf(pg).getByRole('button', { name: 'Submit' })).toBeVisible({ timeout: STEP });
    await panelOf(pg).getByRole('slider').first().focus();
    await pg.keyboard.press('ArrowRight');
    await panelOf(pg).getByRole('button', { name: 'Submit' }).click();
  }
  await expect(panel.getByTestId('listening-live-sliders')).toBeVisible({ timeout: STEP });
  const p2 = (await panel.boundingBox())!;
  const f2 = (await footer.boundingBox())!;
  expect(Math.abs(p2.y + p2.height - (f2.y + f2.height)), 'D42: End round in the same place after the result').toBeLessThanOrEqual(2);
  expect(Math.abs(f2.y - f.y), 'D42: End round in the same place after the result').toBeLessThanOrEqual(1);
  await shot(pageA, 'desktop-d42-result');
  await atMostOneFilled(pageA);

  // D43: Ben ends it; Ada's panel stays on the ended round and nothing moves.
  const before = await boxes(pageA);
  await expect(panelOf(pageB).getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  await panelOf(pageB).getByTestId('listening-end-round-button').click();
  await panelOf(pageB).getByTestId('listening-end-confirm-yes').click();
  await expect(panelOf(pageB).getByTestId('listening-round-footer')).toHaveCount(0, { timeout: STEP });
  await pageA.waitForTimeout(1500);
  await expect(panel.getByTestId('listening-round-thread')).toBeVisible();
  expectSame(before, await boxes(pageA), 'the other person ended the round');
  await shot(pageA, 'desktop-d43-ended-by-other');

  // Ada's × closes the panel.
  await panel.getByTestId('listening-panel-close').click();
  await expect(panelOf(pageA)).toBeHidden();
});

test('D39: over a round\'s thread, the request floats and no box moves', async () => {
  await pageA.getByTestId('call-chat').click();
  const panel = panelOf(pageA);
  // A one-on-one chat has no message threads; the thread a call's panel shows there is a round's.
  await panel.getByTestId('listening-round-line-open').last().click();
  await expect(panel.getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  const before = await boxes(pageA);
  await bAsks();
  expectSame(before, await boxes(pageA), 'a thread, request waiting');
  await shot(pageA, 'desktop-d39-float-thread');
  await bWithdraws();
  expectSame(before, await boxes(pageA), 'a thread, after the withdrawal');
  await panel.getByRole('button', { name: 'Close chat' }).first().click();
  await expect(panelOf(pageA)).toBeHidden();
});

test('D39, D43: Request to listen focuses Accept; your own End round closes your panel; the other person\'s panel stays', async () => {
  await bAsks();
  // D39: one open round per call, so Ada's (opted in) ask brings the floating card's Accept into focus.
  await expect(ask(pageA)).toHaveText('Request to listen');
  await ask(pageA).click();
  await expect(pageA.getByTestId('listening-accept')).toBeFocused();
  await pageA.getByTestId('listening-accept').click();
  const panel = panelOf(pageA);
  await expect(panel.getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  await expect(panelOf(pageB).getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  await panel.getByTestId('listening-end-round-button').click();
  await shot(pageA, 'desktop-d42-end-question');
  await panel.getByTestId('listening-end-confirm-yes').click();
  await expect(panelOf(pageA)).toHaveCount(0, { timeout: STEP });
  await pageB.waitForTimeout(1500);
  await expect(panelOf(pageB).getByTestId('listening-round-thread')).toBeVisible();
  await panelOf(pageB).getByTestId('listening-panel-close').click();
});

// Round 3 review (Opus, GLM): with Ada's round panel closed by her ×, Ben's End round still re-laid out her stage.
test('D39: with your round panel closed, the other person\'s End round moves nothing', async () => {
  await bAsks();
  await pageA.getByTestId('listening-accept').click();
  await expect(panelOf(pageA).getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  await expect(panelOf(pageB).getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  await panelOf(pageA).getByTestId('round-hide').click(); // D65: while a round runs the way out is Hide
  await expect(panelOf(pageA)).toBeHidden();
  const before = await boxes(pageA);
  await panelOf(pageB).getByTestId('listening-end-round-button').click();
  await panelOf(pageB).getByTestId('listening-end-confirm-yes').click();
  await expect(panelOf(pageB).getByTestId('listening-round-footer')).toHaveCount(0, { timeout: STEP });
  await pageA.waitForTimeout(1500);
  expectSame(before, await boxes(pageA), 'panel closed, the other person ended the round');
  await shot(pageA, 'desktop-d39-ended-by-other-panel-closed');
  // D43: Ben's own End round closed his panel.
  await expect(panelOf(pageB)).toHaveCount(0, { timeout: STEP });
});

// P1857 round 7: D91 took the ask out of Meeting chat (Request to listen opens the choice), and D94 made × forget the choice.
test('D46, D65, D94: × in the point-or-story choice closes the panel and forgets the choice; Chat shows the chat', async () => {
  await pageA.getByTestId('call-chat').click();
  const panel = panelOf(pageA);
  await ask(pageA).click();
  await expect(panel.getByTestId('listening-draft-panel')).toBeVisible({ timeout: STEP });
  await shot(pageA, 'desktop-d46-choice');
  await atMostOneFilled(pageA);
  await panel.getByRole('button', { name: 'Close chat' }).click();
  await expect(pageA.locator('[data-testid="call-chat-panel"]:visible')).toHaveCount(0);
  // D65: the Chat button leads to the chat, and Request to listen to the choice, which has no Back.
  await pageA.getByTestId('call-chat').click();
  await expect(panelOf(pageA).getByTestId('composer')).toBeVisible({ timeout: STEP });
  await ask(pageA).click();
  await expect(panelOf(pageA).getByTestId('listening-draft-panel')).toBeVisible({ timeout: STEP });
  await expect(panelOf(pageA).getByTestId('listening-panel-chat')).toHaveCount(0);
  await panelOf(pageA).getByTestId('listening-panel-close').click();
  await pageA.getByTestId('call-chat').click();
  await expect(panelOf(pageA).getByTestId('composer')).toBeVisible();
  expect(crashes).toEqual([]);
});

// Round 3 review (Opus): someone else's request wiped the choice and swapped the panel back to the chat (D39 names the
// choice among what stays untouched); and Request to listen with a kept choice sent a request about nothing.
test('D39, D46: a request to you leaves your choice as it is; Request to listen opens the choice and sends nothing', async () => {
  // The D46 test above leaves the chat open; the call's Chat button would close it.
  if ((await panelOf(pageA).count()) === 0) await pageA.getByTestId('call-chat').click();
  await ask(pageA).click(); // round 7, D91: the choice opens from Request to listen, not from the chat
  await expect(panelOf(pageA).getByTestId('listening-draft-panel')).toBeVisible({ timeout: STEP });
  const before = await boxes(pageA);
  await bAsks();
  await expect(panelOf(pageA).getByTestId('listening-draft-panel')).toBeVisible();
  expectSame(before, await boxes(pageA), 'a choice open, request waiting');
  await bWithdraws();
  await expect(panelOf(pageA).getByTestId('listening-draft-panel')).toBeVisible();
  expectSame(before, await boxes(pageA), 'a choice open, after the withdrawal');

  await panelOf(pageA).getByRole('button', { name: 'Close chat' }).click();
  await expect(pageA.locator('[data-testid="call-chat-panel"]:visible')).toHaveCount(0);
  await ask(pageA).click();
  await expect(panelOf(pageA).getByTestId('listening-draft-panel')).toBeVisible({ timeout: STEP });
  await pageB.waitForTimeout(1500);
  await expect(pageB.getByTestId('listening-accept')).toHaveCount(0);
  await expect(panelOf(pageA).getByTestId('listening-panel-chat')).toHaveCount(0); // D65: no Back
  await panelOf(pageA).getByTestId('listening-panel-close').click();
  await expect(pageA.locator('[data-testid="call-chat-panel"]:visible')).toHaveCount(0);
  expect(crashes).toEqual([]);
});
