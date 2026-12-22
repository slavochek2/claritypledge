/**
 * @file p1857-calm-call-screen.spec.ts
 * @description P1857: the rebuilt call screen in real calls, signed-in people in real Chromium against the real call engine
 * on TEST. One person holds a phone, the other sits at a desktop; a third joins for the group. Whole rounds are played by
 * pressing what a person presses. Chromium's stand-in microphone and camera are the "people".
 * Screenshots go to test-results/p1857-shots (git-ignored).
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1857-calm-call-screen.spec.ts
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
const SHOTS = 'test-results/p1857-shots';
const PHONE = { width: 375, height: 667 };
const DESKTOP = { width: 1280, height: 720 };
const STEP = 20_000;

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  actionTimeout: 20_000,
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let A: TestUser;
let B: TestUser;
let C: TestUser;
let org: TestOrganization | undefined;
let dm = '';
let group = '';
let pageA: Page; // the phone
let pageB: Page; // the desktop
let pageC: Page; // a second desktop, in the group
let browserRef: Browser;
const contexts: BrowserContext[] = [];
const crashes: string[] = [];

const firstName = (u: TestUser) => u.name.split(' ')[0];
const screen = (p: Page) => p.getByTestId('call-screen');
const ask = (p: Page) => p.getByTestId('call-request-to-listen');
const roundView = (p: Page) => p.getByTestId('listening-round-thread');

async function openAs(user: TestUser, path: string, viewport: { width: number; height: number }): Promise<Page> {
  const context = await browserRef.newContext({ viewport, ...(viewport.width < 1000 ? { hasTouch: true, isMobile: true } : {}) });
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
  await page.screenshot({ path: `${SHOTS}/${String(shotNo).padStart(2, '0')}-${name}.png` });
}

/** The controls stay whole on screen, whatever is open (P1845). */
async function expectControlsWhole(page: Page) {
  const size = page.viewportSize()!;
  for (const id of ['chat-call-mute', 'call-chat', 'call-more', 'chat-call-leave']) {
    const box = await page.getByTestId(id).boundingBox({ timeout: 5_000 });
    expect(box, `${id} is drawn`).not.toBeNull();
    expect(box!.x, `${id} left edge`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${id} right edge`).toBeLessThanOrEqual(size.width);
    expect(box!.y + box!.height, `${id} bottom edge`).toBeLessThanOrEqual(size.height);
  }
}

/** Gives the first number: the slider starts in the middle, so `presses` steps from 5, then Submit. */
async function giveNumber(page: Page, who: 'speaker' | 'listener', presses: number) {
  const card = page.getByTestId(`listening-${who}-rating-card`);
  await expect(card).toBeVisible({ timeout: STEP });
  await card.getByRole('slider').focus();
  for (let i = 0; i < Math.max(1, Math.abs(presses)); i += 1) await page.keyboard.press(presses < 0 ? 'ArrowLeft' : 'ArrowRight');
  await card.getByRole('button', { name: 'Submit' }).click();
}

async function slideTo10(page: Page) {
  await page.getByTestId('listening-live-sliders').getByRole('slider').focus();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowRight');
}

async function endFromHeader(page: Page) {
  await page.getByTestId('listening-end-round-button').click();
  await expect(page.getByTestId('listening-end-confirm')).toBeVisible();
  await page.getByTestId('listening-end-confirm-yes').click();
}

/** P1857 D55, D82: the ask opens the choice, in the side panel or in a phone's sheet; D63: Send asks with nothing picked. */
async function askForListening(p: Page) {
  await ask(p).click();
  await expect(p.getByTestId('listening-draft-panel')).toBeVisible({ timeout: STEP });
  await p.getByTestId('listening-draft-ask').click();
}

async function latestRound(conversation: string) {
  const { data } = await supabaseAdmin.from('call_listening_rounds')
    .select('status, speaker_id, listener_id, speaker_slider, listener_slider, verified_10_at')
    .eq('conversation_id', conversation).order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data as { status: string; speaker_id: string; listener_id: string; speaker_slider: number | null; listener_slider: number | null; verified_10_at: string | null } | null;
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1857-calm-call-screen: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B, C] = await Promise.all(['Ada', 'Ben', 'Cy'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  org = await createTestOrganization({ name: `P1857 org ${RUN}` });
  for (const u of [A, B, C]) await createTestMembership(org.id, u.user.id);
  const sa = await signIn(A);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  dm = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  await sa.client.rpc('get_my_chats'); // makes the organisation's group chat
  const { data: g } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'group').eq('org_id', org.id).single();
  if (!dm || !g) throw new Error('chats not created');
  group = (g as { id: string }).id;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).in('id', [dm, group]);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([A, B, C].map((u) => ({ user_id: u.user.id })));
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B, C].filter(Boolean).map((u) => u.user.id);
  const convs = [dm, group].filter(Boolean);
  if (convs.length) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).in('conversation_id', convs).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().in('conversation_id', convs);
    await supabaseAdmin.from('chat_conversations').delete().in('id', convs);
  }
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const id of ids) await deleteTestUser(id).catch(() => undefined);
});

/** What the server and every open screen say when a step fails: a missed update and a refused action look the same from one page. */
// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  console.log('P1857 rounds:', JSON.stringify([await latestRound(dm), await latestRound(group)]));
  for (const [i, c] of contexts.entries()) {
    for (const p of c.pages()) {
      const said = await p.evaluate(() => [...document.querySelectorAll('[data-testid="next-step"], [data-testid="listening-round-thread"], [data-sonner-toast]')].map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')).join(' | ')).catch(() => 'closed');
      console.log(`P1857 page ${i}: ${said || 'no step shown'}`);
      await p.screenshot({ path: `${SHOTS}/failed-page-${i}.png` }).catch(() => undefined);
    }
  }
});

test('smoke: a one-on-one call opens on a phone and a desktop with the calm screen', async () => {
  pageA = await openAs(A, `/chats/c/${dm}`, PHONE);
  pageB = await openAs(B, '/chats', DESKTOP);
  await expect(pageB.getByTestId('chat-list')).toBeVisible({ timeout: 60_000 });
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 60_000 });
  await pageA.getByTestId('chat-call-control').click();
  await expect(pageB.getByTestId('incoming-call')).toBeVisible({ timeout: 45_000 });
  await pageB.getByTestId('incoming-accept').click();
  for (const p of [pageA, pageB]) {
    await expect(screen(p)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
    await expect(p.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
    await expect(ask(p)).toBeVisible({ timeout: STEP });
    await expectControlsWhole(p);
  }
  await shot(pageA, 'phone-call');
  await shot(pageB, 'desktop-call');
  expect(crashes).toEqual([]);
});

test('D79, D82: without having opted in the press opens the principle and the yes sends nothing; then the ask opens the choice, which sends', async () => {
  // Round 2, D20: not opted in, the ask says what it needs first. Round 4, D47: those words are "Review principle".
  await expect(ask(pageA)).toHaveText('Review principle');
  await ask(pageA).click();
  await expect(pageA.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  expect(await latestRound(dm), 'nothing was sent yet').toBeNull();
  await pageA.getByTestId('principle-opt-in-yes').click();
  await expect(pageA.getByTestId('in-call-principle-overlay')).toHaveCount(0);
  await expect(ask(pageA)).toHaveText('Request to listen', { timeout: STEP });
  await expect(pageA.getByTestId('listening-draft-panel')).toHaveCount(0);
  expect(await latestRound(dm), 'the yes sends nothing').toBeNull();
  await askForListening(pageA);
  await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: STEP });
  await expect(pageB.getByTestId('listening-accept')).toBeVisible({ timeout: STEP });
  // Round 2, D22, round 3, D39, and round 5, D72: on the desktop a request to you is the small notice at the top right, no
  // panel opens for it. Round 7, D92: while it waits your own Request to listen is not shown (it was kept, round 3).
  await expect(pageB.getByTestId('listening-request-notice').getByTestId('listening-accept')).toBeVisible();
  await expect(pageB.getByTestId('call-chat-panel')).toBeHidden();
  await expect(ask(pageB)).toHaveCount(0);
  // Round 8, D108: someone not opted in reads it on the button, which was Accept with a line above it (D23).
  await expect(pageB.getByTestId('listening-accept')).toHaveText('Review principle');
  await expect(pageB.getByTestId('listening-accept-order')).toHaveCount(0);
  await shot(pageA, 'phone-asked');
  await shot(pageB, 'desktop-incoming');
});

test('D6: the person asked has not opted in: going back leaves the request waiting, Opt in accepts it', async () => {
  await pageB.getByTestId('listening-accept').click();
  await expect(pageB.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  // Round 2, D23: opened by Accept, the principle has no request line, so the way back is the top bar's Return to call.
  await expect(pageB.getByTestId('in-call-principle-overlay')).not.toContainText('asks you to step into the role');
  await pageB.getByTestId('in-call-principle-overlay').getByRole('button', { name: 'Return to call' }).click();
  await expect(pageB.getByTestId('listening-accept')).toBeVisible({ timeout: STEP });
  expect((await latestRound(dm))?.status).toBe('pending');
  await pageB.getByTestId('listening-accept').click();
  // Round 2, D23: from Accept, the principle's button says what it does, and the request is not repeated inside.
  await expect(pageB.getByTestId('principle-opt-in-yes')).toHaveText('Opt in and listen');
  await shot(pageB, 'desktop-principle-from-accept');
  await pageB.getByTestId('principle-opt-in-yes').click();
  await expect(pageB.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('listening-speaker-rating-card')).toBeVisible({ timeout: STEP });
  await shot(pageA, 'phone-number-needed');
  await shot(pageB, 'desktop-number-needed');
});

test('D7: the Listener answers first and stays hidden; the second answer shows both numbers at once', async () => {
  await giveNumber(pageB, 'listener', -1); // 4
  await expect(pageB.getByTestId('listening-answered-hidden')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('listening-journey-section')).toHaveCount(0);
  await expect(pageA.getByTestId('listening-speaker-rating-card')).toBeVisible();
  await shot(pageB, 'desktop-answered-hidden');
  await giveNumber(pageA, 'speaker', 2); // 7
  for (const p of [pageA, pageB]) {
    await expect(p.getByTestId('listening-shared-understanding')).toContainText('4/10', { timeout: STEP });
    await expect(p.getByTestId('listening-live-sliders')).toBeVisible();
    await expectControlsWhole(p);
  }
  await shot(pageA, 'phone-numbers');
  await shot(pageB, 'desktop-numbers');
});

test('a running round survives folding, the chat, minimising and a reload', async () => {
  await pageA.getByTestId('round-hide').click(); // D65: the arrow is "Hide" (was round-fold)
  await expect(pageA.getByTestId('round-unfold')).toContainText('4/10');
  await shot(pageA, 'phone-folded');
  await pageA.getByTestId('round-unfold').click();
  await expect(pageA.getByTestId('listening-live-sliders')).toBeVisible();

  await pageA.getByTestId('call-chat').click();
  await expect(pageA.getByTestId('call-mobile-drawer')).toBeVisible({ timeout: STEP });
  // D73: the top bar keeps the call's time in every state; nothing about the round replaces it (top-round is gone).
  await expect(pageA.getByTestId('top-round')).toHaveCount(0);
  await expect(pageA.getByTestId('call-screen-status')).toHaveText(/\d+:\d\d/);
  await shot(pageA, 'phone-chat-in-round');
  // Closing what covers the round leads back to it (D73).
  await pageA.getByTestId('call-chat-close').click();
  await expect(pageA.getByTestId('listening-live-sliders')).toBeVisible({ timeout: STEP });

  await pageA.getByTestId('call-minimise').click();
  await expect(screen(pageA)).toBeHidden({ timeout: STEP });
  await pageA.getByTestId('call-bar-return').click();
  await expect(pageA.getByTestId('listening-live-sliders')).toBeVisible({ timeout: STEP });

  // A reload ends this page's part in the call; the round waits for the way back.
  await pageB.reload();
  await pageB.goto(`/chats/c/${dm}`);
  await pageB.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await expect(screen(pageB)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
  await expect(pageB.getByTestId('listening-live-sliders')).toBeVisible({ timeout: STEP });
  expect((await latestRound(dm))?.status).toBe('active');
});

test('D8: the Listener ends the round from its header and is asked once', async () => {
  await endFromHeader(pageB);
  // Round 5, D65 and D74: the phone keeps the round Ben ended in its sheet, says so once, and × closes it.
  await expect(pageA.getByTestId('listening-ended-notice')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByText(/ended the round/)).toHaveCount(1);
  await pageA.getByRole('region', { name: 'Listening round' }).getByRole('button', { name: 'Close', exact: true }).click();
  for (const p of [pageA, pageB]) await expect(ask(p)).toBeVisible({ timeout: STEP });
  expect((await latestRound(dm))?.status).toBe('ended');
});

test('D8: before the yes, Not now and Cancel each take one tap', async () => {
  await askForListening(pageB);
  await expect(pageA.getByTestId('listening-not-now')).toBeVisible({ timeout: STEP });
  await shot(pageA, 'phone-incoming');
  await pageA.getByTestId('listening-not-now').click();
  for (const p of [pageA, pageB]) await expect(ask(p)).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('listening-request-notice')).toHaveCount(0, { timeout: STEP });
  expect((await latestRound(dm))?.status).toBe('declined');

  await askForListening(pageB);
  // Until the other screen has heard of it, its idle step would pass the check below too early.
  await expect(pageA.getByTestId('listening-accept')).toBeVisible({ timeout: STEP });
  await pageB.getByTestId('listening-waiting-cancel').click();
  for (const p of [pageA, pageB]) await expect(ask(p)).toBeVisible({ timeout: STEP });
  // D72: the ask stays under the notice, so the request is over on the phone only once the notice is gone.
  await expect(pageA.getByTestId('listening-request-notice')).toHaveCount(0, { timeout: STEP });
  expect((await latestRound(dm))?.status).toBe('cancelled');
});

test('D7, D8: the Speaker answers first this time, both slide to 10, and the good news carries End round', async () => {
  await askForListening(pageB);
  await pageA.getByTestId('listening-accept').click({ timeout: STEP });
  await giveNumber(pageB, 'speaker', 1); // 6
  await expect(pageB.getByTestId('listening-answered-hidden')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('listening-journey-section')).toHaveCount(0);
  await giveNumber(pageA, 'listener', 3); // 8
  for (const p of [pageA, pageB]) await expect(p.getByTestId('listening-shared-understanding')).toContainText('6/10', { timeout: STEP });
  await slideTo10(pageA);
  await slideTo10(pageB);
  for (const p of [pageA, pageB]) {
    await expect(p.getByTestId('listening-good-news')).toBeVisible({ timeout: STEP });
    await expect(p.getByTestId('listening-end-round-button')).toHaveCount(0);
  }
  await expect(pageB.getByTestId('listening-good-news')).toHaveText(`${firstName(A)} understood you perfectly!`);
  await shot(pageA, 'phone-ten');
  await shot(pageB, 'desktop-ten');
  await expect.poll(async () => Boolean((await latestRound(dm))?.verified_10_at), { timeout: STEP }).toBe(true);
  await pageA.getByTestId('listening-end-round-main').click();
  await expect(pageA.getByTestId('listening-end-confirm')).toHaveCount(0);
  for (const p of [pageA, pageB]) await expect(ask(p)).toBeVisible({ timeout: STEP });
});

test('D17: More opens the finished rounds and the devices over the call', async () => {
  await pageA.getByTestId('call-more').click();
  await expect(pageA.getByTestId('call-sheet-more')).toBeVisible();
  await shot(pageA, 'phone-more');
  await pageA.getByTestId('more-rounds').click();
  await expect(pageA.getByTestId('my-round')).toHaveCount(2);
  await shot(pageA, 'phone-my-rounds');
  await pageA.getByTestId('call-sheet-close').click();
  await pageA.getByTestId('call-more').click();
  await pageA.getByTestId('more-devices').click();
  await expect(pageA.getByTestId('call-sheet-devices')).toBeVisible();
  await shot(pageA, 'phone-devices');
  await pageA.getByTestId('call-sheet-close').click();
  await expect(ask(pageA)).toBeVisible();
});

test('D12, D17: on a phone people, transcription, the chat and its points open over the call, and the call stays', async () => {
  const address = pageA.url();
  await pageA.getByTestId('call-people').click();
  await expect(pageA.getByTestId('call-people-panel')).toContainText(B.name);
  await pageA.getByTestId('call-people-panel').getByRole('button', { name: /close/i }).click();
  await pageA.getByTestId('call-more').click();
  await expect(pageA.getByTestId('more-transcription')).toBeVisible(); // started and stopped on a phone by p1846
  await pageA.getByTestId('call-sheet-close').click();
  await pageA.getByTestId('call-chat').click();
  const panel = pageA.getByTestId('call-mobile-drawer');
  await expect(panel.getByTestId('composer')).toBeVisible({ timeout: STEP });
  await panel.getByTestId('call-panel-more').click();
  await pageA.getByTestId('call-panel-points-item').click();
  await expect(panel.getByTestId('call-points-header')).toBeVisible();
  await shot(pageA, 'phone-points');
  await panel.getByTestId('call-points-back').click();
  await panel.getByTestId('call-chat-close').click();
  await expect(ask(pageA)).toBeVisible();
  await expect(pageA.getByTestId('call-tile')).toHaveCount(2);
  expect(pageA.url()).toBe(address);
  await expectControlsWhole(pageA);
});

test('D12: chat opens beside the call on a desktop and keeps what was typed', async () => {
  await pageB.getByTestId('call-chat').click();
  const panel = pageB.getByTestId('call-chat-panel');
  await expect(panel).toBeVisible({ timeout: STEP });
  const box = panel.getByTestId('composer').getByRole('textbox');
  await box.fill('half a thought');
  await expect(ask(pageB)).toBeVisible();
  await shot(pageB, 'desktop-chat-draft');
  await pageB.getByTestId('call-chat-close').click();
  await pageB.getByTestId('call-chat').click();
  await expect(panel.getByTestId('composer').getByRole('textbox')).toHaveText(/half a thought/);
  await pageB.getByTestId('call-chat-close').click();
});

test('the call ends for both, and nothing crashed', async () => {
  for (const p of [pageA, pageB]) await p.getByTestId('chat-call-leave').click();
  expect(crashes).toEqual([]);
});

test('D3, D5: three people: choose who listens, the pair stands large, the third watches and can end nothing', async () => {
  for (const c of contexts.splice(0)) await c.close();
  pageA = await openAs(A, `/chats/c/${group}`, PHONE);
  pageB = await openAs(B, `/chats/c/${group}`, DESKTOP);
  pageC = await openAs(C, `/chats/c/${group}`, DESKTOP);
  for (const p of [pageA, pageB, pageC]) {
    await p.getByTestId('chat-call-control').click({ timeout: 60_000 });
    await expect(screen(p)).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
  }
  for (const p of [pageA, pageB, pageC]) await expect(p.getByTestId('call-tile')).toHaveCount(3, { timeout: 60_000 });
  await shot(pageA, 'phone-group');

  // The group is its own chat, so the asker opts in once more here. D79: that opens nothing; D82: the choice asks who first.
  await ask(pageA).click();
  await pageA.getByTestId('principle-opt-in-yes').click({ timeout: STEP });
  await expect(pageA.getByTestId('in-call-principle-overlay')).toHaveCount(0);
  await ask(pageA).click();
  await expect(pageA.getByTestId(`listening-partner-chip-${B.user.id}`)).toBeVisible({ timeout: STEP });
  await shot(pageA, 'phone-who-listens');
  await pageA.getByTestId(`listening-partner-chip-${B.user.id}`).click();
  await pageA.getByTestId('listening-draft-ask').click();
  await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: STEP });

  await pageB.getByTestId('listening-accept').click({ timeout: STEP });
  await pageB.getByTestId('principle-opt-in-yes').click({ timeout: STEP });
  await giveNumber(pageA, 'speaker', 2);
  await giveNumber(pageB, 'listener', 1);
  await expect(pageA.getByTestId('listening-shared-understanding')).toContainText('6/10', { timeout: STEP });
  // Round 7, D100 (it replaced D39 here): every window lays a round out alike, a watcher's on a desktop too, so the pair is
  // large on top and the third small below. D99: the watcher's floating card is gone; one line under the top bar names the
  // two, with "See the round" and "Remind roles".
  // the watcher learns of the round over the same delivery as the pair's 6/10 above, so it waits as long (failed once in 3 runs at 5 s)
  await expect(pageC.getByTestId('meeting-pinned-tile')).toHaveCount(2, { timeout: STEP });
  await expect(pageC.getByTestId('call-tile')).toHaveCount(3);
  await expect(pageC.getByTestId('call-round-line').getByTestId('remind-roles')).toBeVisible();
  await shot(pageC, 'desktop-others-round');
  await pageC.getByTestId('call-see-round').click();
  await expect(roundView(pageC)).toBeVisible({ timeout: STEP });
  await expect(pageC.getByTestId('listening-shared-understanding')).toContainText('6/10', { timeout: STEP });
  await expect(pageC.getByRole('slider')).toHaveCount(0);
  await expect(pageC.getByTestId('listening-end-round-button')).toHaveCount(0);
  await shot(pageC, 'desktop-watching');
  // The round stands in the chat's place: Chat shows the chat, and the round stays one tap away.
  await expect(pageC.getByTestId('call-chat')).toHaveAccessibleName(/^Chat/);
  await pageC.getByTestId('call-chat').click();
  await expect(pageC.getByTestId('call-chat-panel').getByTestId('composer')).toBeVisible({ timeout: STEP });
  await expect(pageC.getByTestId('call-see-round').or(pageC.getByTestId('call-return-to-round')).first()).toBeVisible();
  await shot(pageA, 'phone-group-round');
  await shot(pageB, 'desktop-group-round');
  await endFromHeader(pageA);
  for (const p of [pageA, pageB, pageC]) await expect(ask(p)).toBeVisible({ timeout: STEP });
  for (const p of [pageA, pageB, pageC]) await p.getByTestId('chat-call-leave').click();
  expect(crashes).toEqual([]);
});
