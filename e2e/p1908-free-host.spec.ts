/**
 * @file p1908-free-host.spec.ts
 * @description P1908: a host on the Free plan presses Breakout rooms in a real call. The server's own answer decides, nothing is
 * stubbed. In a browser the panel says rooms are part of Premium and Upgrade opens /pricing, which lists them; in the Android
 * app the same panel is text only, with nothing to press that leads to a payment (P1738 D7).
 * Cost: one person alone in two calls, under a minute each. P1908_SHOTS_DIR=<folder> saves the pictures.
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { mkdirSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { ok, signIn, purgeChatFor } from './helpers/test-chat';
import { STORE_APP_PLAN_LINE } from '../supabase/functions/_shared/store-app-plan-line';

test.describe.configure({ mode: 'serial', retries: 0, timeout: 120_000 });
test.use({ permissions: ['microphone', 'camera'], launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });

const SIZES = [[1280, 800], [375, 812], [320, 700]] as const;
let host: TestUser;
let conv = '';

test.beforeAll(async () => {
  const url = process.env.VITE_SUPABASE_URL ?? '';
  if (!url || !isTestProjectUrl(url)) throw new Error('p1908: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  host = await createTestUser({ name: 'Freya Tester' }); // no plan_exempt row: a Free host
  const s = await signIn(host);
  conv = (await ok<{ conversation_id: string }>(s.client.rpc('circle_create', {}), 'circle_create')).conversation_id;
  await ok(supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv).select('id'), 'switch on');
  await ok(supabaseAdmin.from('chat_call_allow').insert({ user_id: host.user.id }).select('user_id'), 'allow');
});

test.afterAll(async () => {
  if (!host) return;
  const id = host.user.id;
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor([], [conv]);
  }
  await supabaseAdmin.from('chat_call_allow').delete().eq('user_id', id);
  await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').eq('created_by', id);
  await purgeChatFor([id]);
  await deleteTestUsers([id]).catch(() => undefined);
});

async function openPanelInCall(page: Page) {
  await setTestSession(page, host.email);
  await page.goto(`/chats/c/${conv}`);
  await page.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(page.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await page.getByTestId('call-more').click();
  await page.getByTestId('more-breakouts').click({ timeout: 15_000 });
  await expect(page.getByTestId('breakout-upgrade')).toBeVisible();
}
async function eachSize(page: Page, name: string, check: () => Promise<void>) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `no sideways scroll at ${width}`).toBeLessThanOrEqual(width);
    await check();
    if (process.env.P1908_SHOTS_DIR) {
      mkdirSync(process.env.P1908_SHOTS_DIR, { recursive: true });
      await page.screenshot({ path: `${process.env.P1908_SHOTS_DIR}/${name}-${width}.png` });
    }
  }
}

test('in a browser: rooms are part of Premium, and Upgrade opens the pricing page that lists them', async ({ page }) => {
  await openPanelInCall(page);
  const panel = page.getByTestId('call-sheet-breakouts');
  const upgrade = panel.getByRole('link', { name: 'Upgrade to Premium' });
  await eachSize(page, 'free-host-browser', async () => {
    await expect(panel.getByText('Breakout rooms are part of Premium.')).toBeVisible();
    await expect(upgrade).toBeInViewport({ ratio: 1 });
    await expect(panel.getByTestId('breakout-set-up')).toHaveCount(0);
  });
  await upgrade.click();
  await expect(page).toHaveURL(/\/pricing\?period=yearly$/);
  await expect(page.getByTestId('plan-includes').nth(1).getByText('Breakout rooms', { exact: true })).toBeVisible();
  // What the person lands on: the page itself, with the call still running in its bar.
  await expect(page.getByTestId('call-screen')).toHaveCount(0);
  await expect(page.getByTestId('call-bar')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  if (process.env.P1908_SHOTS_DIR) await page.screenshot({ path: `${process.env.P1908_SHOTS_DIR}/free-host-after-upgrade.png` });
  await page.getByTestId('call-bar-end').click();
  await expect(page.getByTestId('call-bar')).toHaveCount(0);
});

test('in the Android app: the same panel is text only', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('cp_store_app', JSON.stringify({ shell: 'capacitor', version: null })));
  await openPanelInCall(page);
  const panel = page.getByTestId('call-sheet-breakouts');
  await eachSize(page, 'free-host-app', async () => {
    await expect(panel.getByText('Breakout rooms are part of Premium.')).toBeVisible();
    await expect(panel.getByText(STORE_APP_PLAN_LINE)).toBeInViewport({ ratio: 1 });
    await expect(panel.getByRole('link')).toHaveCount(0);
    await expect(panel.getByRole('button')).toHaveCount(1); // the panel's own close
  });
});
