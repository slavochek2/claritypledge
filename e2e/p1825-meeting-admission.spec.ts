/**
 * @file p1825-meeting-admission.spec.ts
 * @description P1825: "let people in like Google Meet", end to end with real signed-in browser contexts on TEST. A host is in a
 * meeting call; guests open /m/<code> and ask to join; the host sees the chip, the popup and the People panel's "Waiting to be
 * admitted" section, admits one guest and then admits the rest at once; a later knock shows on the minimised pill. Screenshots
 * of each state at the spec's widths go to the P1825 scratch folder for a visual review. Chromium's fake devices stand in for
 * cameras and microphones.
 *
 * Opt-in (it spends real call-engine participant-minutes from the shared allowance, about 14 a run; spec Cost Budget):
 *   P1825_LIVE=1 E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1825-meeting-admission.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { mkdirSync } from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor, type SignedIn } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });
// Same opt-in as e2e/p1688-calls.spec.ts: a plain e2e run never spends call minutes (/finish round 3, Codex).
test.skip(process.env.P1825_LIVE !== '1', 'opt-in: spends real call-engine participant-minutes (P1825_LIVE=1)');

interface Person { u: TestUser; id: string; first: string }

const people: Person[] = [];
let H: Person;
const G: Person[] = []; // four guests
let sH: SignedIn;
let conv = '';
let code = '';
let browserRef: Browser;
let pageH: Page;
const pageG: Page[] = [];
const contexts: BrowserContext[] = [];

async function mk(label: string): Promise<Person> {
  const first = `${label}${RUN}`;
  const u = await createTestUser({ name: `${first} Tester` });
  const p = { u, id: u.user.id, first };
  people.push(p);
  return p;
}

async function openAs(user: TestUser, path: string): Promise<Page> {
  // P1857 D84: the browser was already allowed, so the link page asks nothing of its own (its question: p1857-round6).
  const context = await browserRef.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

/** Sets the viewport, proves it took effect (the window width), and saves a screenshot. */
async function shot(p: Page, name: string, w: number, h: number) {
  await p.setViewportSize({ width: w, height: h });
  await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(w);
  await p.waitForTimeout(400);
  // Playwright's own output folder, unless P1825_SHOTS_DIR names another.
  const dir = process.env.P1825_SHOTS_DIR ?? test.info().outputPath('p1825-shots');
  mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: `${dir}/${name}-${w}x${h}.png` });
}

const SIZES: Array<[number, number]> = [[1280, 800], [768, 1024], [390, 844], [375, 812], [320, 700]];

async function guestAsks(i: number) {
  pageG[i] = await openAs(G[i].u, `/m/${code}`);
  await pageG[i].getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG[i].getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 30_000 });
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1825: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  H = await mk('Hostly');
  for (const l of ['Gone', 'Gtwo', 'Gthree', 'Gfour']) G.push(await mk(l));
  sH = await signIn(H.u);
  const r = await ok<{ conversation_id: string; code: string }>(sH.client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert(people.map((p) => ({ user_id: p.id })));
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = people.map((p) => p.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor([], [conv]);
  }
  if (ids.length) {
    await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
    await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
    await purgeChatFor(ids);
  }
  await deleteTestUsers(people.map((p) => p.id)).catch(() => undefined); // one batch (metered rule 1)
});

test('smoke: the host opens the meeting chat and starts the call; the top row is one row', async () => {
  pageH = await openAs(H.u, `/chats/c/${conv}`);
  await expect(pageH.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageH.getByTestId('chat-call-control').click();
  await expect(pageH.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(pageH.getByTestId('call-top-row')).toBeVisible({ timeout: 15_000 });
});

test('guest 1 asks to join and sees the waiting screen: line, own tile, mic on, camera off, Cancel', async () => {
  await guestAsks(0);
  // The host's popup lasts 8 seconds, so it is checked right after the knock, before any screenshot (/finish round 2).
  const popup = pageH.getByTestId('meeting-waiting-popup');
  await expect(popup).toBeVisible({ timeout: 15_000 });
  await expect(popup).toContainText(new RegExp(`${G[0].first}.* wants to join this call`));
  await expect(popup.getByRole('button', { name: 'Admit' })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'View' })).toBeVisible();
  await shot(pageH, 'host-chip-popup', 1280, 800);
  const g = pageG[0];
  await expect(g.getByTestId('guest-tile')).toBeVisible();
  const mic = g.getByRole('button', { name: 'Turn off microphone' });
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  const cam = g.getByRole('button', { name: 'Turn on camera' });
  await expect(cam).toHaveAttribute('aria-pressed', 'false');
  await expect(g.getByRole('button', { name: 'Cancel' })).toBeVisible();
  for (const [w, h] of SIZES) {
    await shot(g, 'guest-waiting', w, h);
    await expect(g.getByRole('button', { name: 'Cancel' })).toBeVisible();
  }
  await g.setViewportSize({ width: 1280, height: 800 });
});

test('host sees the chip "1 guest waiting" in the top row', async () => {
  const chip = pageH.getByTestId('call-top-row').getByTestId('meeting-waiting-chip');
  await expect(chip).toBeVisible({ timeout: 20_000 });
  await expect(chip).toHaveAttribute('aria-label', '1 guest waiting');
  await expect(chip).toContainText('1 guest waiting');
  await shot(pageH, 'host-chip', 375, 812);
  await shot(pageH, 'host-chip', 320, 700);
  await pageH.setViewportSize({ width: 1280, height: 800 });
});

test('guest 2 asks; the popup\'s View opens People; guest 3 asks with People open: no popup, the chip says 3', async () => {
  await guestAsks(1);
  const popup = pageH.getByTestId('meeting-waiting-popup');
  await expect(popup).toContainText(new RegExp(`${G[1].first}.* wants to join this call`), { timeout: 15_000 });
  await expect(pageH.getByTestId('meeting-waiting-chip')).toHaveAttribute('aria-label', '2 guests waiting', { timeout: 20_000 });
  await popup.getByRole('button', { name: 'View' }).click();
  const panel = pageH.getByTestId('call-people-panel');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await expect(popup).toBeHidden();
  await guestAsks(2);
  await expect(pageH.getByTestId('meeting-waiting-chip')).toHaveAttribute('aria-label', '3 guests waiting', { timeout: 20_000 });
  await expect(popup).toBeHidden();
  await expect(panel.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  const section = pageH.getByTestId('call-waiting-section');
  await expect(section.getByRole('heading', { name: /Waiting to be admitted/ })).toBeVisible();
  await expect(pageH.getByTestId('call-waiting-row')).toHaveCount(3);
  for (const i of [0, 1, 2]) await expect(section).toContainText(G[i].first);
  await expect(section.getByRole('button', { name: 'Admit all' })).toBeVisible();
  await expect(section.getByRole('button', { name: 'Admit', exact: true })).toHaveCount(3);
  await shot(pageH, 'host-people-panel', 1280, 800);
  await shot(pageH, 'host-people-panel', 375, 812);
  await shot(pageH, 'host-people-panel', 320, 700);
  await pageH.setViewportSize({ width: 1280, height: 800 });
});

test('Admit for guest 1 brings them into the meeting chat and call screen', async () => {
  const row = pageH.getByTestId('call-waiting-row').filter({ hasText: G[0].first });
  await row.getByRole('button', { name: 'Admit', exact: true }).click();
  await expect(pageG[0]).toHaveURL(new RegExp(`/chats/c/${conv}`), { timeout: 45_000 });
  await expect(pageG[0].getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(pageH.getByTestId('call-waiting-row')).toHaveCount(2, { timeout: 20_000 });
});

test('Admit all brings guests 2 and 3 in together', async () => {
  await pageH.getByTestId('call-waiting-section').getByRole('button', { name: 'Admit all' }).click();
  for (const i of [1, 2]) {
    await expect(pageG[i]).toHaveURL(new RegExp(`/chats/c/${conv}`), { timeout: 45_000 });
    await expect(pageG[i].getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  }
  await expect(pageH.getByTestId('call-waiting-row')).toHaveCount(0, { timeout: 20_000 });
});

test('a knock while the host has the call minimised shows "· 1 waiting" on the pill', async () => {
  await pageH.getByTestId('call-people-close').click().catch(() => undefined);
  await pageH.getByTestId('call-minimise').click();
  await expect(pageH.getByTestId('call-bar')).toBeVisible({ timeout: 15_000 });
  await guestAsks(3);
  const waiting = pageH.getByTestId('call-bar-waiting');
  await expect(waiting).toContainText('· 1 waiting', { timeout: 20_000 });
  await shot(pageH, 'host-minimised-pill', 1280, 800);
  await shot(pageH, 'host-minimised-pill', 375, 812);
});
