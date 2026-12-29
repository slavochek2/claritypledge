/**
 * @file p1857-round6.spec.ts
 * @description P1857 round 6 (founder's look, 2026-12-19): the walk of D79 to D87 and D89 in one real meeting call on TEST.
 * First the meeting-link page with the browser not asked, allowed, blocked and refusing (D84); then two phones through every
 * row of the phone table; then D81, the role cards (D86) and the transcription (D85) on desktops; then a third person, so
 * the choice asks who (D82). Pictures go to test-results/p1857-round6-walk (git-ignored). No model runs.
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round6.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, chromium, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { ok, purgeChatFor, signIn, RUN } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SHOTS = process.env.P1857_SHOTS_DIR ?? 'test-results/p1857-round6-walk'; // another run empties test-results
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 375, height: 667 };
const NARROW = { width: 320, height: 640 };
const STEP = 20_000;
const END = 'the very last word is lighthouse.';
const STORY = `A long walk along the river taught me something about planning that I did not expect to learn there at all. It took me weeks to see it clearly, and I told nobody, because I was not sure that it would hold once I was back at my desk with the same people and the same calendar; ${END}`;
const POINT = `Listeners should have equal power to end a round rather than leaving control solely to the speaker, because a round that only one person can end is a lecture and not a conversation between two people who both came to be understood; ${END}`;
const FAKE = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP, launchOptions: { args: FAKE } });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let A: TestUser; // the host, with a story and a point
let B: TestUser; // joins by the link with nothing allowed yet
let K: TestUser; // at the link with everything allowed, then the third person
let L: TestUser; // refuses at the browser's question
let M: TestUser; // had blocked the site before
let conv = '';
let code = '';
let browserRef: Browser;
let refusing: Browser;
let pageA: Page;
let pageB: Page;
const stories: string[] = [];
const points: string[] = [];
const contexts: BrowserContext[] = [];
const crashes: string[] = [];

const ask = (p: Page) => p.getByTestId('call-request-to-listen');
const panelOf = (p: Page) => p.getByTestId('call-chat-panel');
const choice = (p: Page) => p.getByTestId('call-mobile-drawer');
const sheetOf = (p: Page) => p.getByTestId('next-step');
const notice = (p: Page) => p.getByTestId('listening-request-notice');
const said = (p: Page) => p.getByTestId('listening-not-now-notice');
const visible = (p: Page, id: string) => p.locator(`[data-testid="${id}"]:visible`);
const myTile = (p: Page) => p.locator('[data-testid="call-tile"][data-local="true"]').first();
const otherTile = (p: Page) => p.locator('[data-testid="call-tile"]:not([data-local])').first();

/** How often this page asked the browser for a microphone or camera (D59, D84: never without a press). */
const asked = (p: Page) => p.evaluate(() => (window as unknown as { askedBrowser: number }).askedBrowser);

async function openAs(browser: Browser, user: TestUser, path: string, viewport: { width: number; height: number }, allowed: boolean, first?: (page: Page) => Promise<void>): Promise<Page> {
  const context = await browser.newContext({ viewport, ...(allowed ? { permissions: ['microphone', 'camera'] } : {}) });
  contexts.push(context);
  await context.addInitScript(() => {
    const w = window as unknown as { askedBrowser: number };
    w.askedBrowser = 0;
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => { w.askedBrowser += 1; return real(c); };
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => crashes.push(e.message.slice(0, 200)));
  await setTestSession(page, user.email);
  await first?.(page);
  await page.goto(path);
  return page;
}

/** The person blocked this site's microphone and camera in the browser earlier. */
async function block(page: Page) {
  const own = await page.context().newCDPSession(page);
  const { targetInfo } = await own.send('Target.getTargetInfo');
  const all = await page.context().browser()!.newBrowserCDPSession();
  for (const name of ['microphone', 'camera']) await all.send('Browser.setPermission', { permission: { name }, setting: 'denied', origin: new URL(pageA.url()).origin, browserContextId: targetInfo.browserContextId });
}

async function size(p: Page, s: { width: number; height: number }) {
  await p.setViewportSize(s);
  await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(s.width);
}

async function shot(page: Page, name: string) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** D19: at most one filled button in view, on top at its own centre. The page on the link is dark: there filled is its own blue. */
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

/** Nothing on the page is wider than the phone. */
const fits = async (p: Page, when: string) => expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${when}: nothing wider than the screen`).toBeLessThanOrEqual(0);

/** Whether the text's last word can be scrolled into view inside `box`, and is drawn there with nothing over it. */
const lastWordShown = (box: Locator) => box.evaluate((el, end) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const at = (n.textContent ?? '').lastIndexOf(end);
    if (at < 0) continue;
    const word = document.createRange();
    word.setStart(n, at + end.length - 11);
    word.setEnd(n, at + end.length);
    n.parentElement!.scrollIntoView({ block: 'end' });
    const r = word.getBoundingClientRect();
    if (r.width === 0) continue;
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (top !== null && n.parentElement!.contains(top)) return true;
  }
  return false;
}, END);

/** D83: the closed line opens to the last word with one press, at both phone sizes, and closes again. Left as it was. */
async function opensAndCloses(p: Page, line: Locator, body: Locator, stays: Locator | null, when: string, picture: string) {
  const was = (await line.getAttribute('aria-expanded')) === 'true';
  for (const s of [NARROW, PHONE]) {
    await size(p, s);
    if ((await line.getAttribute('aria-expanded')) === 'true') { await line.scrollIntoViewIfNeeded(); await line.click(); }
    await expect(line, `${when}, ${s.width}: closed`).toHaveAttribute('aria-expanded', 'false');
    await shot(p, `${picture}-closed-${s.width}`);
    await oneFilled(p, `${when}, ${s.width}, closed`);
    await line.click();
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(() => lastWordShown(body), { message: `${when}, ${s.width}: the last word can be read`, timeout: STEP }).toBe(true);
    if (stays) await expect(stays, `${when}, ${s.width}: what to do stays in view`).toBeInViewport({ ratio: 1 });
    await oneFilled(p, `${when}, ${s.width}, open`);
    await fits(p, `${when}, ${s.width}, open`);
    await shot(p, `${picture}-open-${s.width}`);
  }
  if (!was) { await line.scrollIntoViewIfNeeded(); await line.click(); await expect(line).toHaveAttribute('aria-expanded', 'false'); }
}

async function optIn(p: Page) {
  await expect(p.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  await p.getByTestId('principle-opt-in-yes').click();
  await expect(p.getByTestId('in-call-principle-overlay')).toHaveCount(0);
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

type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (l: Locator): Promise<Box> => (await l.first().boundingBox())!;

/** The stage, the pictures, the tray, Clarify and the panel, once at rest: the same twice in a row. */
async function partsAtRest(page: Page): Promise<string> {
  const read = () => page.evaluate(() => JSON.stringify(['call-stage-viewport', 'call-controls-bar', 'call-chat-panel', 'call-tile', 'call-above-tray', 'call-clarify', 'call-transcribe']
    .flatMap((id) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)].filter((e) => e.offsetParent !== null)
      .map((e, i) => { const r = e.getBoundingClientRect(); return [`${id}#${i}`, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }))));
  let last = await read();
  for (let i = 0; i < 20; i += 1) {
    await page.waitForTimeout(200);
    const now = await read();
    if (now === last) return now;
    last = now;
  }
  throw new Error('the call screen never came to rest');
}

/** A asks with nothing picked, from the choice; B's answer comes next. */
async function askWithNothing(p: Page) {
  await ask(p).click();
  await visible(p, 'listening-draft-ask').click();
  await expect(visible(p, 'listening-waiting-cancel')).toBeVisible({ timeout: STEP });
}

async function admit() {
  const popup = pageA.getByTestId('meeting-waiting-popup');
  await expect(popup).toBeVisible({ timeout: STEP });
  await popup.getByRole('button', { name: 'Admit' }).click();
  await expect(popup).toHaveCount(0, { timeout: STEP });
}
const waiting = (p: Page) => expect(p.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 30_000 });
const inCall = (p: Page) => expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });

test.beforeAll(async ({ browser }) => {
  if (!isTestProjectUrl(SUPABASE_URL)) throw new Error('p1857-round6: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  browserRef = browser;
  // Chrome's stand-in for "Block" at its own question: every request for a microphone or camera is refused.
  refusing = await chromium.launch({ args: ['--use-fake-ui-for-media-stream=deny', '--use-fake-device-for-media-stream'] });
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B, K, L, M] = await Promise.all(['Ada', 'Ben', 'Kim', 'Lee', 'Mia'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  const r = await ok<{ conversation_id: string; code: string }>((await signIn(A)).client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
  await ok(admin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv), 'switch on');
  await ok(admin.from('chat_call_allow').insert([A, B, K, L, M].map((u) => ({ user_id: u.user.id }))), 'allow');
  await ok(admin.from('plan_exempt').insert({ user_id: A.user.id }).select('user_id'), 'no plan limits'); // goes with the profile; the plan's lines are p1822-call-prompts
  for (const content of [STORY, 'The day I changed my mind about remote work.', 'What my first customer taught me.']) {
    stories.push((await ok<{ id: string }>(admin.from('stories').insert({ author_id: A.user.id, content, visibility: 'public' }).select('id').single(), 'story')).id);
  }
  const point = await ok<{ id: string }>(admin.from('points').insert({ statement: POINT, first_validator_id: A.user.id, visibility: 'public', tags: [], system_tags: ['st1'] }).select('id').single(), 'point');
  points.push(point.id);
  await ok(admin.from('point_positions').upsert([A, B].map((u) => ({ point_id: point.id, user_id: u.user.id, position: 'agree' })), { onConflict: 'point_id,user_id' }), 'positions');
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  await refusing?.close().catch(() => undefined);
  const ids = [A, B, K, L, M].filter(Boolean).map((u) => u.user.id);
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
    await step('sessions', () => admin.from('clarity_sessions').delete().in('creator_profile_id', ids));
    if (points.length) {
      await step('badges', () => admin.from('badge_points').delete().in('point_id', points));
      await step('positions', () => admin.from('point_positions').delete().in('point_id', points));
      await step('points', () => admin.from('points').delete().in('id', points));
    }
    if (stories.length) await step('stories', () => admin.from('stories').delete().in('id', stories));
    await step('chats', () => purgeChatFor(ids, conv ? [conv] : []));
    await step('users', () => deleteTestUsers(ids));
  }
  if (failures.length) throw new Error(`p1857-round6 cleanup failed: ${failures.join('; ')}`);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of contexts.entries()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/failed-page-${i}.png` }).catch(() => undefined);
});

test('smoke, D84: not asked yet: the page asks first; "Continue without" joins with both off, and the microphone comes on in the call', async () => {
  pageA = await openAs(browserRef, A, `/chats/c/${conv}`, DESKTOP, true);
  await pageA.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await inCall(pageA);
  const ready = pageA.getByTestId('meeting-ready-card').getByRole('button', { name: 'Close' });
  if (await ready.isVisible()) await ready.click();

  pageB = await openAs(browserRef, B, `/m/${code}`, PHONE, false);
  // Round 8, D105: the question opens with the step; it opened at the press of "Ask to join" before.
  await expect(pageB.getByTestId('mic-question-allow')).toHaveText('Allow microphone and camera', { timeout: 60_000 });
  await expect(pageB.getByTestId('mic-question-without')).toHaveText('Continue without');
  await expect(pageB.getByRole('button', { name: 'Ask to join' })).toHaveCount(0);
  expect(await asked(pageB), 'the page\'s question is not the browser\'s').toBe(0);
  for (const s of [NARROW, PHONE, DESKTOP]) {
    await size(pageB, s);
    await oneFilled(pageB, `D84's question, ${s.width}`);
    await fits(pageB, `D84's question, ${s.width}`);
    await shot(pageB, `01-microphone-question-${s.width}`);
  }
  await pageB.getByTestId('mic-question-without').click();
  // P1955: the answer is the press that asks to join.
  await waiting(pageB);
  await size(pageB, PHONE);
  await shot(pageB, '02-waiting-without');
  await admit();
  await inCall(pageB);
  await expect(otherTile(pageA)).toHaveAttribute('data-muted', 'true', { timeout: 60_000 });
  expect(await asked(pageB), 'in the call, and the browser was never asked').toBe(0);
  await shot(pageB, '03-in-the-call-without');
  await pageB.getByTestId('chat-call-mute').click();
  await expect(otherTile(pageA), 'the other person hears the microphone come on').not.toHaveAttribute('data-muted', 'true', { timeout: STEP });
  expect(await asked(pageB)).toBeGreaterThan(0);
  await expect(myTile(pageB)).not.toHaveAttribute('data-muted', 'true');
  expect(crashes).toEqual([]);
});

for (const [what, who, browser, allowed, blocked] of [
  ['allowed', () => K, () => browserRef, true, false],
  ['refused at the browser\'s question', () => L, () => refusing, false, false],
  ['blocked', () => M, () => refusing, false, true],
] as const) {
  test(`D84: ${what}: the person asks to join and is in the call once let in`, async () => {
    const page = await openAs(browser(), who(), `/m/${code}`, PHONE, allowed, blocked ? block : undefined);
    const button = page.getByRole('button', { name: 'Ask to join' });
    const name = what.split(' ')[0];
    if (!allowed && !blocked) {
      // Round 8, D105: the question stands there as the step opens.
      await expect(page.getByTestId('mic-question-allow')).toBeVisible({ timeout: 60_000 });
      await shot(page, `04-${name}`);
      await page.getByTestId('mic-question-allow').click(); // and the browser says no
    }
    const answered = !allowed && !blocked; // P1955: the answer to the question asks to join, also when the browser then says no
    if (!answered) await expect(button).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('mic-question')).toHaveCount(0);
    if (blocked) {
      await expect(page.getByTestId('guest-hint').first()).toHaveText('Allow microphone'); // D105: it read "Blocked"
      await expect(page.getByTestId('guest-unblock')).toBeVisible();
    }
    if (allowed || blocked) await shot(page, `04-${name}`);
    if (!answered) await button.click();
    await waiting(page);
    await shot(page, `05-${name}-waiting`);
    await admit();
    await inCall(page);
    await expect(page.getByTestId('call-tile')).toHaveCount(3, { timeout: 60_000 });
    if (allowed) await expect(myTile(page)).not.toHaveAttribute('data-muted', 'true', { timeout: STEP });
    else await expect(myTile(page)).toHaveAttribute('data-muted', 'true', { timeout: STEP });
    await shot(page, `06-${name}-in-the-call`);
    if (!allowed) {
      // Turning it on asks the browser now; the refusal leaves the person in the call, muted.
      await page.getByTestId('chat-call-mute').click();
      await expect(page.getByText(/microphone could not be turned on/i)).toBeVisible({ timeout: STEP });
      await expect(myTile(page)).toHaveAttribute('data-muted', 'true');
      await expect(page.getByTestId('call-screen')).toBeVisible();
      await shot(page, `07-${name}-unmute-refused`);
    }
    await page.getByTestId('chat-call-leave').click();
    if (!allowed && !blocked) {
      // Let in before, the link leads straight into the call: the refusal keeps them out of nothing.
      await expect(page.getByText('You left the meeting')).toBeVisible({ timeout: STEP });
      await page.goto(`/m/${code}`);
      await inCall(page);
      await expect(myTile(page)).toHaveAttribute('data-muted', 'true', { timeout: 60_000 });
      expect(await asked(page), 'the link opening asks the browser nothing').toBe(0);
      await page.getByTestId('chat-call-leave').click();
    }
    await page.context().close();
    await expect(pageA.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
    expect(crashes).toEqual([]);
  });
}

test('D79: on a phone and on a desktop the yes only opts in: nothing opens, nothing is sent', async () => {
  await size(pageA, PHONE);
  for (const p of [pageA, pageB]) await p.getByTestId('chat-call-camera').click();
  for (const p of [pageA, pageB]) await expect.poll(() => p.locator('[data-testid="call-tile"] video').evaluateAll((vs) => vs.filter((v) => (v as HTMLVideoElement).videoWidth > 0).length), { timeout: 30_000 }).toBe(2);
  await expect(ask(pageA)).toHaveText('Review principle');
  for (const s of [NARROW, PHONE]) {
    await size(pageA, s);
    await oneFilled(pageA, `not opted in, ${s.width}`);
    await shot(pageA, `10-not-opted-in-${s.width}`);
  }
  await ask(pageA).click();
  await optIn(pageA);
  await expect(ask(pageA)).toHaveText('Request to listen', { timeout: STEP });
  await expect(pageA.getByTestId('listening-draft-panel')).toHaveCount(0);
  await expect(choice(pageA)).toHaveCount(0);
  await shot(pageA, '11-just-opted-in');

  await size(pageB, DESKTOP);
  await ask(pageB).click();
  await optIn(pageB);
  await expect(ask(pageB)).toHaveText('Request to listen', { timeout: STEP });
  await expect(panelOf(pageB)).toBeHidden();
  await shot(pageB, '11-just-opted-in-desktop');
  await size(pageB, PHONE);
  await expect(notice(pageB)).toHaveCount(0);
  const { count } = await admin.from('call_listening_rounds').select('id', { count: 'exact', head: true }).eq('conversation_id', conv);
  expect(count, 'no request was sent').toBe(0);
});

test('D82, D83, D94: the phone\'s choice: search with the keyboard, a story, × forgets it, full text', async () => {
  // The host's own card about the meeting is up: it steps aside for the sheet and is there again after it.
  const ready = pageA.getByTestId('meeting-ready-card');
  await pageA.getByTestId('meeting-details-button').click();
  await expect(ready).toBeVisible();
  await ask(pageA).click();
  const c = choice(pageA);
  await expect(c.getByText('What about? (optional)')).toBeVisible({ timeout: STEP });
  await expect(c.getByTestId(`listening-topic-story-${stories[0]}`)).toBeVisible({ timeout: STEP });
  await expect(c.getByTestId('listening-draft-ask')).toHaveText('Send listening request'); // D80
  for (const s of [NARROW, PHONE]) {
    await size(pageA, s);
    // The pictures stay in view above, and the call's buttons below are whole and can be pressed.
    const [sheet, tray] = [await boxOf(c), await boxOf(pageA.getByTestId('call-controls-bar'))];
    expect(sheet.y, `${s.width}: the sheet leaves room for the pictures`).toBeGreaterThan(s.height * 0.15);
    await expect.poll(() => pageA.evaluate(([x, y]) => Boolean(document.elementsFromPoint(x!, y!).find((e) => !e.closest('[data-testid="call-top-bar"]'))?.closest('[data-testid="call-tile"]')), [s.width / 2, sheet.y - 24]), { message: `${s.width}: a picture is in view above the sheet, nothing over it`, timeout: STEP }).toBe(true);
    expect(sheet.y + sheet.height, `${s.width}: the sheet ends above the call's buttons`).toBeLessThanOrEqual(tray.y + 1);
    for (const id of ['chat-call-mute', 'chat-call-leave']) {
      expect(await pageA.getByTestId(id).evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), `${s.width}: ${id} can be pressed`).toBe(true);
    }
    await expect(c.getByTestId('listening-draft-ask')).toBeInViewport({ ratio: 1 });
    await expect(ready).toBeHidden();
    await oneFilled(pageA, `the choice, ${s.width}`);
    await fits(pageA, `the choice, ${s.width}`);
    await shot(pageA, `12-choice-${s.width}`);
  }

  // A phone's keyboard shrinks only the visual viewport, which a computer's browser does not do: it is set here.
  const keyboard = (px: number) => pageA.evaluate((inset) => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, get: () => window.innerHeight - inset });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, px);
  for (const [s, keys] of [[NARROW, 260], [PHONE, 280]] as const) {
    await size(pageA, s);
    await c.getByTestId('listening-topic-search').click();
    await keyboard(keys);
    await expect(c.getByTestId('listening-draft-ask'), 'Send steps aside for the keyboard').toBeHidden();
    const [first, sheet] = [await boxOf(c.locator('[data-testid^="listening-topic-story-"], [data-testid^="listening-topic-point-"]')), await boxOf(c)];
    expect(sheet.y + sheet.height, `${s.width}: the sheet ends at the keyboard`).toBeLessThanOrEqual(s.height - keys + 1);
    expect(first.y + first.height, `${s.width}: a row of the list is whole above the keyboard`).toBeLessThanOrEqual(s.height - keys);
    await shot(pageA, `13-choice-keyboard-${s.width}`);
    await keyboard(0);
    await c.getByTestId('listening-topic-search').blur();
    await expect(c.getByTestId('listening-draft-ask')).toBeVisible();
  }
  // Held sideways the sheet covers the call's buttons, and it still ends at the keyboard.
  await size(pageA, { width: PHONE.height, height: PHONE.width });
  await c.getByTestId('listening-topic-search').click();
  await keyboard(180);
  await expect.poll(async () => { const b = await boxOf(c); return Math.round(b.y + b.height); }, { message: 'sideways: the sheet ends at the keyboard' }).toBe(PHONE.width - 180);
  await keyboard(0);
  await c.getByTestId('listening-topic-search').blur();
  await size(pageA, PHONE);

  await c.getByTestId('listening-topic-search').fill('river');
  await c.getByTestId(`listening-topic-story-${stories[0]}`).click();
  await expect(c.getByTestId('listening-topic-change')).toBeVisible();
  await expect(c.getByTestId('listening-topic-remove')).toBeVisible();
  const line = c.getByTestId('listening-topic-selected-line');
  await opensAndCloses(pageA, line, c.getByTestId('listening-topic-card-area'), c.getByTestId('listening-draft-ask'), 'picked', '14-picked');
  await c.getByTestId('listening-panel-close').click();
  await expect(c).toBeHidden(); // P1857 round 7, D94 (it replaced "× keeps it"): × closes the choice and forgets it
  await expect(ready).toBeVisible();
  await size(pageA, { width: 320, height: 520 }); // no room for all of it: it scrolls below the top bar, which never covers its ×
  await ready.getByRole('button', { name: 'Close' }).click();
  await expect(ready).toHaveCount(0);
  await size(pageA, PHONE);
  await ask(pageA).click();
  await expect(c.getByTestId(`listening-topic-story-${stories[0]}`), 'the choice opens empty (D94)').toBeVisible({ timeout: STEP });
  await expect(line).toHaveCount(0);
  await c.getByTestId('listening-topic-search').fill('river');
  await c.getByTestId(`listening-topic-story-${stories[0]}`).click();
  await line.click(); // opened in the choice, it stays open below (D83)
  await c.getByTestId('listening-draft-ask').click();
});

test('D83, D81: waiting and the other phone\'s notice open the story in full; Not now closes the sheet by itself', async () => {
  const sheet = sheetOf(pageA);
  await expect(sheet.getByTestId('listening-waiting-cancel')).toBeVisible({ timeout: STEP });
  const line = sheet.getByTestId('listening-topic-line');
  await expect(line, 'opened in the choice, still open while the request waits').toHaveAttribute('aria-expanded', 'true');
  await opensAndCloses(pageA, line, sheet.getByTestId('listening-round-topic'), sheet.getByTestId('listening-waiting-cancel'), 'waiting', '15-waiting');

  await expect(notice(pageB)).toBeVisible({ timeout: STEP });
  const about = notice(pageB).getByTestId('request-topic');
  await expect(about).toHaveText('See the story'); // round 8, D107: was "About a story" + "Show all"
  await opensAndCloses(pageB, about, notice(pageB).getByTestId('request-topic-body'), notice(pageB).getByTestId('listening-accept'), 'the notice', '16-notice');

  await notice(pageB).getByTestId('listening-not-now').click();
  await expect(said(pageA)).toHaveText(/: not now$/, { timeout: STEP });
  await expect(pageA.getByTestId('listening-round-thread')).toHaveCount(0);
  await expect(ask(pageA)).toHaveText('Request to listen');
  await expect(visible(pageA, 'call-clarify').or(visible(pageA, 'call-transcribe'))).toBeVisible();
  await oneFilled(pageA, 'they said Not now');
  await shot(pageA, '17-not-now');
  await expect(said(pageA), 'gone after a few seconds').toHaveCount(0, { timeout: 10_000 });
});

test('D82: sent with nothing picked, and withdrawn', async () => {
  await askWithNothing(pageA);
  await expect(notice(pageB)).toBeVisible({ timeout: STEP });
  await expect(notice(pageB).getByTestId('request-topic')).toHaveCount(0);
  await shot(pageA, '18-waiting-nothing-picked');
  await visible(pageA, 'listening-waiting-cancel').click();
  await expect(notice(pageB)).toHaveCount(0, { timeout: STEP });
  await expect(said(pageB)).toHaveCount(0);
  await expect(ask(pageA)).toBeVisible();
});

test('D83, D87: a point through a whole round on two phones, opened and closed in every step', async () => {
  await ask(pageA).click();
  const c = choice(pageA);
  await c.getByTestId('listening-topic-search').fill('equal power');
  await c.getByTestId(`listening-topic-point-${points[0]}`).click();
  await opensAndCloses(pageA, c.getByTestId('listening-topic-selected-line'), c.getByTestId('listening-topic-card-area'), c.getByTestId('listening-draft-ask'), 'a point picked', '20-point-picked');
  await c.getByTestId('listening-draft-ask').click();
  const about = notice(pageB).getByTestId('request-topic');
  await expect(about).toHaveText('See the point', { timeout: STEP }); // round 8, D107: was "About a point" + "Show all"
  await about.click();
  await expect.poll(() => lastWordShown(notice(pageB).getByTestId('request-topic-body')), { timeout: STEP }).toBe(true);
  await notice(pageB).getByTestId('listening-accept').click();

  const [a, b] = [sheetOf(pageA), sheetOf(pageB)];
  await expect(b.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: STEP });
  await expect(b.getByTestId('listening-topic-line'), 'opened in the notice, still open in the round').toHaveAttribute('aria-expanded', 'true');
  for (const [p, s, who] of [[pageA, a, 'speaker'], [pageB, b, 'listener']] as const) {
    await expect(s.getByTestId(`listening-${who}-rating-card`)).toBeVisible({ timeout: STEP });
    await opensAndCloses(p, s.getByTestId('listening-topic-line'), s.getByTestId('listening-round-topic'), s.getByRole('button', { name: 'Submit' }), `number needed, ${who}`, `21-number-needed-${who}`);
    // D87: "You", the check without its word, no bars on a good connection.
    await expect(myTile(p).getByTestId('call-tile-name')).toHaveText('You');
    const mark = myTile(p).getByTestId('tile-review-principle'); // on your own picture it is also the way to the principle
    await expect(mark).toHaveAttribute('data-opted-in', 'true');
    await expect(mark).toHaveText('');
    await expect(p.locator('[data-testid="connection-bars"]:visible:not([data-quality="poor"]):not([data-quality="lost"])')).toHaveCount(0);
  }
  await b.getByTestId('listening-topic-line').scrollIntoViewIfNeeded();
  if ((await b.getByTestId('listening-topic-line').getAttribute('aria-expanded')) === 'true') await b.getByTestId('listening-topic-line').click();
  await rate(pageA, 'speaker', 1);
  await expect(a.getByTestId('listening-waiting-reveal').or(a.getByTestId('listening-answered-hidden')).first()).toBeVisible({ timeout: STEP });
  await shot(pageA, '22-answered-first');
  await rate(pageB, 'listener', 2);
  await expect(a.getByTestId('listening-shared-understanding')).toContainText('/10', { timeout: STEP });
  await opensAndCloses(pageA, a.getByTestId('listening-topic-line'), a.getByTestId('listening-round-topic'), a.getByRole('slider'), 'both answered', '23-both-answered');
  for (const p of [pageA, pageB]) await toTen(p);
  await expect(a.getByTestId('listening-good-news')).toBeVisible({ timeout: STEP });
  // Round 11, D124 (it replaces "the point stands at 10/10 and stays after the end"): the good news stands without it.
  for (const s of [NARROW, PHONE]) { await size(pageA, s); await expect(a.getByTestId('listening-round-topic'), `10/10, ${s.width}`).toHaveCount(0); await oneFilled(pageA, `10/10, ${s.width}`); await shot(pageA, `24-ten-${s.width}`); }
  await a.getByTestId('listening-end-round-main').click();
  // D81: a round that had started stays on the other phone until ×; after a 10/10 its point does not come back (D124).
  await expect(b.getByTestId('listening-ended-notice')).toBeVisible({ timeout: STEP });
  for (const s of [NARROW, PHONE]) { await size(pageB, s); await expect(b.getByTestId('listening-round-topic'), `ended, ${s.width}`).toHaveCount(0); await shot(pageB, `25-ended-by-the-other-${s.width}`); }
  await b.getByTestId('listening-panel-close').click();
  // D87: outside a round the words are back. Round 11, D122: your own small picture has no name on a phone; the other's has.
  await expect(pageB.getByTestId('call-self-view')).toBeVisible();
  await expect(myTile(pageB).getByTestId('call-tile-name')).toHaveCount(0);
  await expect(otherTile(pageB).getByTestId('call-tile-name')).toHaveText(A.name);
  await expect(otherTile(pageB).getByTestId('tile-opted-in')).toHaveText(/Opted in/);
  // Both cameras of the walk still show a picture (the one thing seen while looking for D88's black one).
  for (const p of [pageA, pageB]) expect(await p.locator('[data-testid="call-tile"] video').evaluateAll((vs) => vs.filter((v) => (v as HTMLVideoElement).videoWidth > 0 && !(v as HTMLVideoElement).paused).length)).toBe(2);
  expect(crashes).toEqual([]);
});

test('D81 on a desktop: the panel is as before the request; hidden, or the chat or Your Mirror in front, nothing moves', async () => {
  for (const p of [pageA, pageB]) await size(p, DESKTOP);
  const panel = panelOf(pageA);
  await pageA.getByTestId('call-chat').click();
  await expect(panel.getByTestId('composer')).toBeVisible({ timeout: STEP });
  const chatOpen = await partsAtRest(pageA);
  await askWithNothing(pageA);
  await shot(pageA, '30-desktop-waiting');
  await notice(pageB).getByTestId('listening-not-now').click({ timeout: STEP });
  await expect(said(pageA)).toBeVisible({ timeout: STEP });
  await expect(panel.getByTestId('composer'), 'the chat is back').toBeVisible();
  await expect(panel.getByTestId('listening-declined-notice')).toHaveCount(0);
  const n = await boxOf(pageA.locator('[data-call-notice]').filter({ has: said(pageA) })); // round 9, D113: the card, its × beside the words
  expect(n.y, 'at the top').toBeLessThan(DESKTOP.height / 4);
  expect(n.x + n.width, 'at the right, beside the panel').toBeGreaterThan((await boxOf(panel)).x - 40);
  await oneFilled(pageA, 'desktop, not now');
  await shot(pageA, '31-desktop-not-now-chat-back');
  expect(await partsAtRest(pageA)).toBe(chatOpen);
  await expect(said(pageA)).toHaveCount(0, { timeout: 10_000 });

  for (const [what, before] of [
    ['hidden', async () => { await panel.getByTestId('round-hide').click(); await expect(panel).toBeHidden(); }],
    ['the chat in front', async () => { await pageA.getByTestId('call-chat').click(); await expect(panel.getByTestId('composer')).toBeVisible(); }],
    ['Your Mirror in front', async () => { await pageA.getByTestId('call-chat').click(); await panel.getByTestId('call-tab-mirror').click(); }],
  ] as const) {
    if (await panel.isHidden()) await pageA.getByTestId('call-chat').click();
    await panel.getByTestId('call-tab-chat').click();
    await askWithNothing(pageA);
    await before();
    await partsAtRest(pageA);
    const stage = await boxOf(pageA.getByTestId('call-stage-viewport'));
    const open = await panel.isVisible();
    await notice(pageB).getByTestId('listening-not-now').click({ timeout: STEP });
    await expect(said(pageA), what).toBeVisible({ timeout: STEP });
    await partsAtRest(pageA);
    expect(await panel.isVisible(), `${what}: the panel stays as it is`).toBe(open);
    expect(await boxOf(pageA.getByTestId('call-stage-viewport')), `${what}: no picture moves`).toEqual(stage);
    if (what === 'Your Mirror in front') await expect(panel.getByTestId('call-mirror-tab')).toBeVisible();
    await shot(pageA, `32-desktop-not-now-${what.split(' ').join('-')}`);
    await expect(said(pageA)).toHaveCount(0, { timeout: 10_000 });
  }
  await panel.getByTestId('call-chat-close').click();
});

test('D86: both role cards have one size at 1024, 1280 and 1440, with the panel open and closed, and no word is cut', async () => {
  await askWithNothing(pageA);
  await notice(pageB).getByTestId('listening-accept').click({ timeout: STEP });
  await expect(panelOf(pageA).getByTestId('listening-speaker-rating-card')).toBeVisible({ timeout: STEP });
  const cards = () => pageA.evaluate(() => ['role-card-speaker', 'role-card-listener'].map((id) => {
    const el = [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)].find((e) => e.offsetParent !== null);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const words = document.createRange();
    words.selectNodeContents(el.querySelector('[data-testid="role-card-full"], [data-testid="tile-role-only"]')!);
    const lines = [...words.getClientRects()].filter((x) => x.width > 0);
    const right = Math.max(...lines.map((x) => x.right));
    const tile = el.closest('[data-testid="call-tile"]')?.getBoundingClientRect();
    return { w: r.width, h: r.height, job: Boolean(el.querySelector('[data-testid="role-card-job"]')), cut: right > r.right + 0.5 || Math.max(...lines.map((x) => x.bottom)) > r.bottom + 0.5, strip: (r.right - right) / parseFloat(getComputedStyle(el.querySelector('p') ?? el).fontSize), inTile: !tile || (r.left >= tile.left && r.right <= tile.right && r.height <= tile.height / 3 + 1) };
  }));
  for (const width of [1024, 1280, 1440]) {
    await size(pageA, { width, height: 800 });
    for (const open of [true, false]) {
      if ((await panelOf(pageA).isVisible()) !== open) await (open ? pageA.getByTestId('call-round-return') : panelOf(pageA).getByTestId('round-hide')).click();
      await partsAtRest(pageA);
      const when = `${width}, panel ${open ? 'open' : 'closed'}`;
      await expect.poll(async () => { const [s, l] = await cards(); return s && l ? Math.max(Math.abs(s.w - l.w), Math.abs(s.h - l.h)) : 99; }, { message: `${when}: one size`, timeout: 5_000 }).toBeLessThanOrEqual(1);
      const [s, l] = await cards();
      console.log('ROLE-CARDS', when, JSON.stringify([s, l]));
      for (const card of [s!, l!]) {
        expect(card.cut, `${when}: no word cut`).toBe(false);
        expect(card.inTile, `${when}: inside its picture, at most a third of its height`).toBe(true);
      }
      expect(s!.job, `${when}: both show the job, or neither`).toBe(l!.job);
      expect(Math.max(s!.strip, l!.strip), `${when}: no empty strip beside either text`).toBeLessThanOrEqual(1.5);
      await shot(pageA, `40-role-cards-${width}-${open ? 'panel' : 'closed'}`);
    }
  }
  await size(pageA, DESKTOP);
  if (await panelOf(pageA).isHidden()) await pageA.getByTestId('call-round-return').click();
  await panelOf(pageA).getByTestId('listening-end-round-button').click();
  await panelOf(pageA).getByTestId('listening-end-confirm-yes').click();
  await panelOf(pageB).getByTestId('listening-panel-close').click({ timeout: STEP });
});

test('D85, D89: muted there is no Join; unmuting joins by itself; a failed automatic join still offers Join', async () => {
  const join = pageB.getByTestId('call-live-session').getByRole('button');
  await pageB.getByTestId('chat-call-mute').click();
  await expect(myTile(pageB)).toHaveAttribute('data-muted', 'true', { timeout: STEP });
  await pageA.getByTestId('call-transcribe').click();
  await confirmStart(pageA); // D128
  await expect(pageA.getByTestId('call-clarify')).toBeVisible({ timeout: 60_000 });
  await expect(pageB.getByTestId('call-live-session')).toContainText('is transcribing', { timeout: STEP }); // D85: the line stays
  await pageB.waitForTimeout(3_000);
  await expect(join, 'muted: no Join').toHaveCount(0);
  // Round 9, D114 (it replaced "no button while muted"): Clarify stays; its press starts nothing and says to unmute.
  await expect(visible(pageB, 'call-transcribe')).toHaveText('Clarify');
  await visible(pageB, 'call-transcribe').click();
  await expect(panelOf(pageB).getByTestId('call-mirror-muted')).toBeVisible({ timeout: STEP }); // the panel reads its list first
  await shot(pageB, '50-muted-while-transcribing');
  await size(pageB, PHONE);
  await shot(pageB, '50-muted-while-transcribing-phone');
  await size(pageB, DESKTOP);

  // The automatic join is refused by the server once: then, and only then, Join is offered.
  const room = await ok<{ id: string }>(admin.from('transcribe_rooms').select('id').eq('conversation_id', conv).is('ended_at', null).single(), 'room');
  const seats = async () => (await ok<{ id: string }[]>(admin.from('transcribe_room_members').select('id').eq('room_id', room.id).eq('profile_id', B.user.id), 'seats')).length;
  expect(await seats(), 'muted: not in the transcription').toBe(0);
  const JOINS = /\/rpc\/(enter|join)_transcribe_room/;
  let tried = 0;
  let refuse: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { refuse = resolve; });
  await pageB.route(JOINS, async (r) => {
    tried += 1;
    await held;
    await r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"e2e: refused"}' });
  });
  await pageB.getByTestId('chat-call-mute').click();
  await expect.poll(() => tried, { message: 'unmuting joins by itself', timeout: STEP }).toBeGreaterThan(0);
  await pageB.waitForTimeout(1_500);
  await expect(join, 'no Join while it joins by itself').toHaveCount(0);
  refuse();
  await expect(join).toBeVisible({ timeout: 60_000 });
  await expect(panelOf(pageB).getByTestId('call-mirror-cold')).toHaveText('Only you see thisClarify tells you what it understood from what was just said.'); // D129: the words stand first
  await shot(pageB, '51-automatic-join-failed');
  await pageB.unroute(JOINS);
  await pageB.getByTestId('chat-call-mute').click();
  await expect(join, 'muted again: no Join').toHaveCount(0);
  await pageB.getByTestId('chat-call-mute').click();
  await expect(pageB.getByTestId('call-clarify').or(join)).toBeVisible({ timeout: 60_000 });
  if (await join.isVisible()) await join.click(); // one failed try may hold the automatic one back; the press still works
  await expect(pageB.getByTestId('call-clarify')).toBeVisible({ timeout: 60_000 });
  await expect.poll(seats, { timeout: STEP }).toBe(1);
  // Round 9, D114 (the explanation stood here at once): nobody has spoken yet, so Your Mirror says it is listening.
  await expect(panelOf(pageB).getByTestId('call-mirror-listening')).toBeVisible();
  await expect(panelOf(pageB).getByTestId('mirror-intro')).toHaveCount(0);
  await expect(pageB.getByTestId('call-transcribe-everyone')).toContainText(`started by ${A.name}`);
  await shot(pageB, '52-unmuted-in-the-transcript');
  expect(crashes).toEqual([]);
});

test('D82, D79 in a group: the choice asks who first; a third person\'s yes opens nothing', async () => {
  const pageK = await openAs(browserRef, K, `/m/${code}`, PHONE, true); // let in before: the link leads straight into the call
  await inCall(pageK);
  for (const p of [pageA, pageB, pageK]) await expect(p.getByTestId('call-tile')).toHaveCount(3, { timeout: 60_000 });
  await ask(pageK).click();
  await optIn(pageK);
  await expect(ask(pageK)).toHaveText('Request to listen', { timeout: STEP });
  await expect(choice(pageK)).toHaveCount(0);

  // The panel left open on the desktop becomes the sheet on the phone, a moment after the resize: wait for it, then close it.
  const wasOpen = await panelOf(pageA).isVisible();
  await size(pageA, PHONE);
  if (wasOpen) await expect(choice(pageA)).toBeVisible({ timeout: STEP });
  if (await choice(pageA).isVisible()) await choice(pageA).getByTestId('call-chat-close').click();
  await expect(choice(pageA)).toHaveCount(0);
  await ask(pageA).click();
  const c = choice(pageA);
  await expect(c.getByTestId(`listening-partner-chip-${B.user.id}`)).toBeVisible({ timeout: STEP });
  await expect(c.getByText('What about? (optional)')).toHaveCount(0);
  await oneFilled(pageA, 'a group, who');
  await shot(pageA, '60-group-who');
  await c.getByTestId(`listening-partner-chip-${B.user.id}`).click();
  await c.getByTestId('listening-topic-search').fill('river');
  await c.getByTestId(`listening-topic-story-${stories[0]}`).click();
  await expect(c.getByTestId('listening-draft-ask')).toBeInViewport({ ratio: 1 });
  for (const s of [NARROW, PHONE]) {
    await size(pageA, s);
    await oneFilled(pageA, `a group, a story picked, ${s.width}`);
    await fits(pageA, `a group, a story picked, ${s.width}`);
    await shot(pageA, `61-group-picked-${s.width}`);
  }
  await c.getByTestId('listening-draft-ask').click();
  await expect(visible(pageA, 'listening-waiting-cancel')).toBeVisible({ timeout: STEP });
  await expect(notice(pageB)).toBeVisible({ timeout: STEP });
  await expect(notice(pageK)).toHaveCount(0);
  await visible(pageA, 'listening-waiting-cancel').click();
  await expect(notice(pageB)).toHaveCount(0, { timeout: STEP });
  expect(crashes).toEqual([]);
});
