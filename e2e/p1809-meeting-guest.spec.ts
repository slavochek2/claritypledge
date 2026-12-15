/**
 * @file p1809-meeting-guest.spec.ts
 * @description P1809 end to end on TEST: a signed-out person opens a meeting link, types a name, accepts the terms, waits, is let
 * in by a host who sees "guest", and is in the call with no email or password. Then the edges: outside the meeting they see
 * "Sign up to continue"; leaving offers "Sign up to keep this"; a signed-in person never sees the door.
 *
 * Opt-in (it spends a few real call-engine participant-minutes):
 *   P1809_LIVE=1 npx playwright test --project=chromium e2e/p1809-meeting-guest.spec.ts
 */
// e2e-exclusive: the call engine is shared.
import { mkdirSync } from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { ok, signIn, purgeChatFor } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });
test.skip(process.env.P1809_LIVE !== '1', 'opt-in: spends real call-engine participant-minutes (P1809_LIVE=1)');

let browserRef: Browser;
let host: TestUser;
let member: TestUser;
let pageH: Page;
let pageG: Page;
let guestId = '';
let conv = '';
let code = '';
const contexts: BrowserContext[] = [];
/** Every request of the guest's browser the server refused, and the page's own errors. */
const refusedCalls: string[] = [];
const pageErrors: string[] = [];

async function open(path: string, as?: TestUser): Promise<Page> {
  const context = await browserRef.newContext({ viewport: { width: 1280, height: 800 } });
  contexts.push(context);
  const page = await context.newPage();
  if (as) await setTestSession(page, as.email);
  await page.goto(path);
  return page;
}

async function shot(p: Page, name: string, sizes: Array<[number, number]> = [[1280, 800], [768, 1024], [375, 812], [320, 700]]) {
  const dir = process.env.P1809_SHOTS_DIR ?? test.info().outputPath('shots');
  mkdirSync(dir, { recursive: true });
  for (const [w, h] of sizes) {
    await p.setViewportSize({ width: w, height: h });
    await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(w);
    expect(await p.evaluate(() => document.documentElement.scrollWidth), `${name} fits at ${w}`).toBeLessThanOrEqual(w);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${dir}/${name}-${w}.png` });
  }
  await p.setViewportSize({ width: 1280, height: 800 });
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || !isTestProjectUrl(SUPABASE_URL)) throw new Error('p1809: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  browserRef = browser;
  host = await createTestUser({ name: 'Hana Host' });
  member = await createTestUser({ name: 'Mia Member' });
  const sH = await signIn(host);
  const r = await ok<{ conversation_id: string; code: string }>(sH.client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
});

test.afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  if (conv) await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  const ids = [host?.user.id, member?.user.id, guestId].filter(Boolean);
  await purgeChatFor(ids, conv ? [conv] : []);
  if (guestId) {
    await supabaseAdmin.from('clarity_sessions').delete().eq('creator_profile_id', guestId);
    await supabaseAdmin.auth.admin.deleteUser(guestId);
  }
  await deleteTestUsers([host?.user.id, member?.user.id].filter(Boolean));
});

test('the door: continue as guest, a name, the terms, and the waiting screen', async () => {
  pageG = await open(`/m/${code}`);
  pageG.on('response', (r) => {
    if (r.url().startsWith(SUPABASE_URL) && r.status() >= 400) refusedCalls.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  pageG.on('pageerror', (e) => pageErrors.push(e.message));
  await expect(pageG.getByRole('heading', { name: 'Join the meeting' })).toBeVisible({ timeout: 30_000 });
  await expect(pageG.getByText('Or sign in to join')).toBeVisible();
  await shot(pageG, '1-door');
  await pageG.getByRole('button', { name: 'Continue as guest' }).click();
  await expect(pageG.getByRole('heading', { name: 'Enter your name to join' })).toBeVisible();

  // Neither an empty name nor an unticked box makes an account.
  await pageG.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG.getByTestId('door-error')).toBeVisible();
  await pageG.getByPlaceholder('Enter your name').fill('Gina Guest');
  await pageG.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG.getByTestId('door-error')).toBeVisible();
  expect(await pageG.evaluate(() => Object.keys(localStorage).filter((k) => k.endsWith('-auth-token')))).toEqual([]);
  await shot(pageG, '2-name');

  await pageG.getByRole('checkbox').click();
  await pageG.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG.getByTestId('guest-tile')).toBeVisible({ timeout: 30_000 });
  guestId = await pageG.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token'));
    return k ? (JSON.parse(localStorage.getItem(k)!) as { user: { id: string } }).user.id : '';
  });
  expect(guestId).not.toBe('');
  await expect(pageG.getByTestId('guest-refused')).toHaveCount(0);
  await shot(pageG, '3-waiting');
  console.log('REFUSED-DOOR', JSON.stringify([...new Set(refusedCalls)]));
});

test('the host sees "guest" within 5 seconds and admits them; the guest is in the call', async () => {
  pageH = await open(`/chats/c/${conv}`, host);
  await pageH.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(pageH.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  // A fresh knock with the host's tab in front: cancel, ask again, time it.
  await pageG.getByRole('button', { name: 'Cancel' }).click();
  await expect(pageG.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 15_000 });
  await expect(pageH.getByTestId('meeting-waiting-chip')).toBeHidden({ timeout: 20_000 });
  await pageH.bringToFront();
  await pageG.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG.getByTestId('guest-tile')).toBeVisible({ timeout: 15_000 });
  await expect(pageH.getByTestId('meeting-waiting-popup')).toContainText('guest', { timeout: 5_000 });
  await expect(pageH.getByTestId('meeting-waiting-chip')).toHaveAttribute('aria-label', '1 guest waiting', { timeout: 5_000 });
  await shot(pageH, '4-host-popup', [[1280, 800]]);
  await pageH.getByTestId('meeting-waiting-popup').getByRole('button', { name: 'View' }).click();
  const row = pageH.getByTestId('call-waiting-row');
  await expect(row).toContainText('Gina Guest');
  await expect(row.getByTestId('guest-label')).toHaveText('guest');
  await shot(pageH, '5-host-people');
  await row.getByRole('button', { name: 'Admit', exact: true }).click();
  await expect(pageG).toHaveURL(new RegExp(`/chats/c/${conv}`), { timeout: 45_000 });
  await expect(pageG.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(pageH.getByTestId('call-people-row').filter({ hasText: 'Gina Guest' }).getByTestId('guest-label')).toBeVisible({ timeout: 30_000 });
  await shot(pageG, '6-guest-in-call');
  await pageG.setViewportSize({ width: 320, height: 700 });
  for (const id of ['chat-call-mute', 'chat-call-leave']) {
    const box = await pageG.getByTestId(id).boundingBox();
    expect(box!.x, `${id} left edge`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${id} right edge`).toBeLessThanOrEqual(320);
  }
  await pageG.setViewportSize({ width: 1280, height: 800 });
  const { data } = await supabaseAdmin.from('profiles').select('email').eq('id', guestId).single();
  expect((data as { email: string | null }).email).toBeNull();
});

// Changed (founder, 2026-12-15): for a guest the call is the meeting. Leaving it leaves the meeting chat too.
test('leaving the call ends the meeting for the guest: sign-up offered, no chat behind it', async () => {
  await pageG.getByTestId('chat-call-leave').click();
  await expect(pageG.getByText('You left the meeting')).toBeVisible({ timeout: 15_000 });
  await expect(pageG.getByText('Sign up to keep this')).toBeVisible();
  await expect(pageG.getByRole('button', { name: 'Rejoin' })).toBeVisible();
  await expect(pageG.getByTestId('call-left-back')).toHaveCount(0);
  await shot(pageG, '7-left');
  await expect.poll(async () => {
    const { data } = await supabaseAdmin.from('chat_circle_members').select('left_at').eq('conversation_id', conv).eq('profile_id', guestId).single();
    return data?.left_at !== null;
  }, { timeout: 20_000 }).toBe(true);
  await pageG.goto(`/chats/c/${conv}`);
  await expect(pageG.getByRole('heading', { name: 'Sign up to continue' })).toBeVisible({ timeout: 30_000 });
  await expect(pageG.getByTestId('held-back-to-meeting')).toHaveAttribute('href', `/m/${code}`);
  await shot(pageG, '8-chat-after');
});

test('outside the meeting a guest sees "Sign up to continue"', async () => {
  for (const path of ['/feed', '/chats', '/me', '/events']) {
    await pageG.goto(path);
    await expect(pageG.getByRole('heading', { name: 'Sign up to continue' }), path).toBeVisible({ timeout: 30_000 });
  }
  await shot(pageG, '9-sign-up');
  await pageG.getByTestId('held-sign-up').click();
  await expect(pageG.getByTestId('held-sign-up-google')).toBeVisible();
  await shot(pageG, '10-sign-up-options');
  test.info().annotations.push({ type: 'refused', description: JSON.stringify([...new Set(refusedCalls)]) });
  console.log('REFUSED', JSON.stringify([...new Set(refusedCalls)]), 'ERRORS', JSON.stringify(pageErrors));
  expect(pageErrors).toEqual([]);
});

test('a signed-in person opening the link never sees the door', async () => {
  const p = await open(`/m/${code}`, member);
  await expect(p.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 30_000 });
  await expect(p.getByRole('button', { name: 'Continue as guest' })).toHaveCount(0);
  await expect(p.getByPlaceholder('Enter your name')).toHaveCount(0);
});
