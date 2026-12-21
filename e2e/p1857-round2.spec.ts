/**
 * @file p1857-round2.spec.ts
 * @description P1857 round 2 (founder's look, approved 2026-12-17) in real calls on TEST, two signed-in people at
 * desktops: the caller's ringing screen (D38), the two-person layout and its switch in More (D35), the Record panel's
 * plan line (D36), the chat's ask row and Your Mirror (D29, D31), and a desktop round: the request above the tray, the
 * panel's Chat and ×, the bar back, and the line above the tray (D22, D26, D27). Screenshots go to
 * test-results/p1857-round2-shots (git-ignored) for the visual check.
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round2.spec.ts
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
const SHOTS = 'test-results/p1857-round2-shots';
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
let org: TestOrganization | undefined;
let dm = '';
let pageA: Page;
let pageB: Page;
let browserRef: Browser;
const contexts: BrowserContext[] = [];
const crashes: string[] = [];

const screen = (p: Page) => p.getByTestId('call-screen');
const ask = (p: Page) => p.getByTestId('call-request-to-listen');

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

/** Your own picture is drawing frames, not a black box (R1): a playing video with a size. */
async function ownVideoPlays(page: Page, where: string) {
  await expect.poll(() => page.getByTestId(where).locator('video').first().evaluate((v: HTMLVideoElement) => !v.paused && v.videoWidth > 0 && v.readyState >= 2).catch(() => false), { timeout: STEP }).toBe(true);
}

/** At most one filled button in view (D19): a filled blue button is bg-blue-600 or the default Button. */
async function filledButtons(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, a[role="button"]')]
    .filter((b) => b.offsetParent !== null && getComputedStyle(b).backgroundColor === 'rgb(37, 99, 235)')
    .map((b) => (b.dataset.testid ?? b.innerText).slice(0, 40)));
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1857-round2: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B] = await Promise.all(['Ada', 'Ben'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  org = await createTestOrganization({ name: `P1857 r2 org ${RUN}` });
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

test('smoke, D38: the caller\'s ringing screen: camera off shows the picture; camera on fills the screen at full brightness', async () => {
  pageA = await openAs(A, `/chats/c/${dm}`);
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 60_000 });

  // Camera off (a voice call): today's picture and name.
  await pageA.getByTestId('chat-call-control').click();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'ringing', { timeout: STEP });
  await expect(pageA.getByTestId('call-ringing-self')).toHaveCount(0);
  await shot(pageA, 'desktop-ringing-camera-off');
  await pageA.getByTestId('call-cancel').click();
  await expect(screen(pageA)).toBeHidden({ timeout: STEP });

  // Camera on (a video call): your own camera, full screen, full brightness; the name and status small at the top.
  await pageA.getByTestId('chat-call-video').click();
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'ringing', { timeout: STEP });
  const self = pageA.getByTestId('call-ringing-self');
  await expect(self).toBeVisible({ timeout: STEP });
  expect(await self.evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
  const box = (await self.boundingBox())!;
  expect(box.width).toBeGreaterThan(DESKTOP.width * 0.9);
  await expect(pageA.getByTestId('call-screen-status').first()).toBeVisible();
  await expect(pageA.getByTestId('call-cancel')).toBeVisible();
  await shot(pageA, 'desktop-ringing-camera-on');
  await pageA.setViewportSize(PHONE);
  await expect(self).toBeVisible();
  await shot(pageA, 'phone-ringing-camera-on');
  await pageA.setViewportSize(DESKTOP);

  pageB = await openAs(B, '/chats');
  await expect(pageB.getByTestId('incoming-call')).toBeVisible({ timeout: 45_000 });
  await pageB.getByTestId('incoming-accept').click();
  for (const p of [pageA, pageB]) {
    await expect(screen(p)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
    await expect(p.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
  }
  expect(crashes).toEqual([]);
});

test('D35: the other person large, you in the corner; More switches to side by side, and the choice survives a reload', async () => {
  await expect(pageA.getByTestId('call-duo')).toHaveAttribute('data-layout', 'spotlight', { timeout: STEP });
  const self = (await pageA.getByTestId('call-self-view').boundingBox())!;
  const stage = (await pageA.getByTestId('call-stage-viewport').boundingBox())!;
  expect(self.x + self.width).toBeGreaterThan(stage.x + stage.width - 40);
  expect(self.width).toBeLessThan(stage.width / 3);
  await ownVideoPlays(pageA, 'call-self-view');
  await shot(pageA, 'desktop-duo-spotlight');

  await pageA.getByTestId('call-more').click();
  const row = pageA.getByTestId('more-side-by-side');
  await expect(row).toContainText('Off');
  await shot(pageA, 'desktop-more-side-by-side-row');
  await row.click();
  await expect(pageA.getByTestId('call-duo')).toHaveAttribute('data-layout', 'side-by-side');
  await ownVideoPlays(pageA, 'call-duo');
  await expect.poll(() => pageA.getByTestId('call-duo').locator('video').evaluateAll((vs) => vs.filter((v) => (v as HTMLVideoElement).videoWidth > 0 && !(v as HTMLVideoElement).paused).length), { timeout: STEP }).toBe(2);
  await shot(pageA, 'desktop-duo-side-by-side');

  // A reload ends this page's part in the call; back in it, the choice is still there.
  await pageA.reload();
  await pageA.goto(`/chats/c/${dm}`);
  await pageA.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await expect(screen(pageA)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
  await expect(pageA.getByTestId('call-duo')).toHaveAttribute('data-layout', 'side-by-side', { timeout: STEP });
  await pageA.getByTestId('call-more').click();
  await pageA.getByTestId('more-side-by-side').click();
  await expect(pageA.getByTestId('call-duo')).toHaveAttribute('data-layout', 'spotlight');
});

test('D36: the Record panel\'s plan line sits under the explanation', async () => {
  await pageA.getByTestId('call-more').click();
  await pageA.getByTestId('call-more-record').click();
  const panel = pageA.getByTestId('record-panel');
  await expect(panel).toBeVisible({ timeout: STEP });
  const plan = panel.getByTestId('record-panel-plan');
  // Test people are on the free plan, so the panel says so once the plan is read (up to 3 s), in place of Start.
  await expect(plan).toBeVisible({ timeout: STEP });
  await expect(panel.getByTestId('record-panel-start')).toHaveCount(0);
  const below = await panel.evaluate((el) => el.querySelector('[data-testid="record-panel-body"]')?.nextElementSibling?.getAttribute('data-testid'));
  expect(below).toBe('record-panel-plan');
  await shot(pageA, 'desktop-record-panel');
  expect((await filledButtons(pageA)).length, 'at most one filled button (D19)').toBeLessThanOrEqual(1);
  await pageA.getByTestId('record-panel-close').click();
  await expect(panel).toBeHidden();
});

test('D29, D31: the chat offers the ask in sight; Your Mirror says nobody transcribes and offers AI transcription', async () => {
  await pageA.getByTestId('call-chat').click();
  const panel = pageA.getByTestId('call-chat-panel');
  await expect(panel).toBeVisible({ timeout: STEP });
  // P1857 round 7, D91 (it replaced D29's ask in the chat): no ask at the top of Meeting chat; Request to listen does it.
  await expect(panel.getByTestId('call-panel-ask-topic')).toHaveCount(0);
  await shot(pageA, 'desktop-chat-ask-row');
  await panel.getByTestId('call-tab-mirror').click();
  await expect(panel.getByTestId('call-mirror-cold')).toBeVisible();
  // D69: on a desktop, AI transcribe is always the one above the tray, never in the panel.
  await expect(panel.getByTestId('mirror-start-transcribing')).toHaveCount(0);
  await expect(pageA.getByTestId('call-ask-pair').getByTestId('call-transcribe')).toBeVisible();
  await shot(pageA, 'desktop-mirror-cold');
  await panel.getByTestId('call-tab-chat').click();
  await pageA.getByTestId('call-chat-close').click();
  await expect(panel).toBeHidden();
});

test('D22, D26, D27: a desktop round: the request above the tray; the panel\'s Chat and the bar back; × closes, and the line above the tray returns', async () => {
  // Ben asks; neither has opted in, so each sees the principle first (D6).
  await ask(pageB).click();
  await expect(pageB.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  await pageB.getByTestId('principle-opt-in-yes').click();
  await expect(pageB.getByTestId('in-call-principle-overlay')).toHaveCount(0);
  await ask(pageB).click(); // D79: the yes only opts in
  // D55 (round 4): the choice, then the waiting line, stand in the asker's side panel.
  await pageB.getByTestId('listening-draft-ask').click({ timeout: STEP });
  await expect(pageB.getByTestId('call-chat-panel').getByTestId('listening-pending-waiting')).toBeVisible({ timeout: STEP });
  await shot(pageB, 'desktop-asker-waiting');

  await expect(pageA.getByTestId('listening-accept')).toBeVisible({ timeout: STEP });
  // D72: a request to you is the small notice at the top right (was the round card above the tray).
  await expect(pageA.getByTestId('listening-request-notice')).toBeVisible();
  await expect(pageA.getByTestId('call-chat-panel')).toBeHidden();
  await shot(pageA, 'desktop-request-above-tray');
  // With the chat open, the request stands over the panel (D56) and its Accept is blue-bordered (D19).
  await pageA.getByTestId('call-chat').click();
  await expect(pageA.getByTestId('call-chat-panel')).toBeVisible();
  await expect(pageA.getByTestId('listening-accept')).toBeVisible();
  // Round 7, D93 (D22's rule): Accept is blue-bordered only while another filled button is on screen. An empty chat's Send
  // rests, so Accept stays filled; with words typed Send is filled, and Accept is blue-bordered, not filled and not faded.
  // Blue-bordered is the outline variant's look, blue-50 behind a blue-600 border (P1529 G1; review round 1, Opus).
  await expect(pageA.getByTestId('listening-accept')).toHaveCSS('background-color', 'rgb(37, 99, 235)');
  const draft = pageA.getByTestId('call-chat-panel').getByTestId('composer').getByRole('textbox');
  await draft.fill('A word typed');
  await expect(pageA.getByTestId('listening-accept')).toHaveCSS('background-color', 'rgb(239, 246, 255)');
  await expect(pageA.getByTestId('listening-accept')).toHaveCSS('border-top-color', 'rgb(37, 99, 235)');
  await expect(pageA.getByTestId('listening-accept')).toHaveCSS('opacity', '1');
  await shot(pageA, 'desktop-request-chat-open');
  await draft.fill('');
  // Review round 1 (Opus): the request's own row in the chat does not close the panel on a desktop; the request keeps its
  // one place, and the panel goes on showing the chat. D72: the notice is left of the panel and covers nothing in it.
  await pageA.getByTestId('call-chat-panel').getByTestId('listening-round-line-open').last().click();
  await pageA.waitForTimeout(500);
  await expect(pageA.getByTestId('call-chat-panel')).toBeVisible();
  await expect(pageA.getByTestId('call-chat-panel').getByTestId('composer')).toBeVisible();
  await expect(pageA.getByTestId('listening-accept')).toHaveCount(1);
  await pageA.getByTestId('call-chat-close').click();

  await pageA.getByTestId('listening-accept').click();
  await expect(pageA.getByTestId('principle-opt-in-yes')).toHaveText('Opt in and listen', { timeout: STEP });
  await pageA.getByTestId('principle-opt-in-yes').click();

  // The running round opens the panel by itself.
  const panel = pageA.getByTestId('call-chat-panel');
  await expect(panel.getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  await expect(panel.getByTestId('listening-panel-chat')).toHaveCount(0); // D65: no Back
  await expect(panel.getByTestId('round-hide')).toBeVisible();
  await shot(pageA, 'desktop-round-panel');

  // D65, D69: Hide closes the panel; the Chat button then shows the chat with the bar.
  await panel.getByTestId('round-hide').click();
  await expect(panel).toBeHidden();
  await pageA.getByTestId('call-chat').click();
  const bar = panel.getByTestId('call-return-to-round');
  await expect(bar).toHaveText(/Listening round · your rating is needed/, { timeout: STEP }); // D73
  await shot(pageA, 'desktop-chat-with-round-bar');
  await panel.getByTestId('call-tab-mirror').click();
  await expect(bar).toBeVisible();
  await bar.click();
  await expect(panel.getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });

  await panel.getByTestId('round-hide').click(); // D65: a running round is hidden, not closed
  await expect(pageA.getByTestId('call-chat-panel')).toBeHidden();
  const back = pageA.getByTestId('call-round-return');
  await expect(back).toContainText('Back to round'); // D69
  await expect(back).toBeVisible({ timeout: STEP });
  await shot(pageA, 'desktop-round-line-above-tray');
  await back.click();
  await expect(pageA.getByTestId('listening-round-thread')).toBeVisible({ timeout: STEP });
  expect(crashes).toEqual([]);
});
