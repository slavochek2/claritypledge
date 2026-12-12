/**
 * @file p1822-call-prompts.spec.ts
 * @description P1822 item 6, browser half, in real Chromium against TEST: a Free host (no plan row, not exempt, enforce on) is in
 * a circle call with person A; person B joins as the third person and is admitted (not refused). B sees their own grace line
 * counting down; the host sees B listed as graced with an Upgrade link to /pricing; A sees no grace line. Optionally the host's
 * 90-minute notice appears once the call's ends_at is within 10 minutes. The 5-minute removal is proven by
 * scripts/test-p1822-grace.sh (server half); nothing here waits for it. Screenshots: test-results/p1822-call-shots (git-ignored).
 *
 * Run: npx playwright test e2e/p1822-call-prompts.spec.ts --project=chromium --retries=0
 */
// e2e-exclusive: the call allow list and call rows are read by every run's call checks (as e2e/p1711-chat-calls.spec.ts).
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1822-call-shots';
const WIDTHS = [[1280, 800], [375, 700], [320, 700]] as const;

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let H: TestUser;
let A: TestUser;
let B: TestUser;
let conv = '';
let pageH: Page;
let pageA: Page;
let pageB: Page;
const contexts: Array<{ close: () => Promise<void> }> = [];

async function open(browser: import('@playwright/test').Browser, user: TestUser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  contexts.push(context);
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(`/chats/c/${conv}`);
  return page;
}

async function shoot(page: Page, who: string) {
  for (const [w, h] of WIDTHS) {
    await page.setViewportSize({ width: w, height: h });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(w);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${who}-${w}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1822-call-prompts: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  const { data: ps, error: pe } = await supabaseAdmin.from('plan_settings').select('enforce').limit(1).single();
  if (pe) throw new Error(`plan_settings: ${pe.message}`);
  if (!ps?.enforce) throw new Error('p1822-call-prompts: plan_settings.enforce is false on TEST; this test needs it on and never changes it');
  H = await createTestUser({ name: `Hostly ${RUN}` });
  A = await createTestUser({ name: `Annie ${RUN}` });
  B = await createTestUser({ name: `Bobby ${RUN}` });
  const sh = await signIn(H);
  const r = await ok<{ conversation_id: string }>(sh.client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  const { error: em } = await supabaseAdmin.from('chat_circle_members').insert(
    [A, B].map((u) => ({ conversation_id: conv, profile_id: u.user.id, way: 'host' })),
  );
  if (em) throw new Error(`members: ${em.message}`);
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([H, A, B].map((u) => ({ user_id: u.user.id })));
  if (e3) throw new Error(`allow: ${e3.message}`);
  // The host is Free: no plan row, not exempt.
  const { data: pl } = await supabaseAdmin.from('user_plans').select('user_id').eq('user_id', H.user.id);
  const { data: ex } = await supabaseAdmin.from('plan_exempt').select('user_id').eq('user_id', H.user.id);
  expect((pl ?? []).length + (ex ?? []).length, 'host is Free').toBe(0);
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const users = [H, A, B].filter(Boolean);
  const ids = users.map((u) => u.user.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor([], [conv]);
  }
  if (ids.length) {
    await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
    await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
    await purgeChatFor(ids);
    await deleteTestUsers(ids).catch(() => undefined);
  }
});

test('host and A are in the call; B joins as the third person and is admitted with a grace line', async ({ browser }) => {
  pageH = await open(browser, H);
  await expect(pageH.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageH.getByTestId('chat-call-control').click();
  await expect(pageH.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });

  pageA = await open(browser, A);
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageA.getByTestId('chat-call-control').click();
  await expect(pageA.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });

  pageB = await open(browser, B);
  await expect(pageB.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageB.getByTestId('chat-call-control').click();
  // Admitted, not refused.
  await expect(pageB.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(pageB.getByTestId('call-screen')).not.toHaveAttribute('data-mode', 'refused');
});

test('B sees their own grace line counting down, with no Upgrade link', async () => {
  const line = pageB.getByTestId(`call-plan-grace-${B.user.id}`);
  await expect(line).toBeVisible({ timeout: 45_000 });
  await expect(line).toContainText(/^Your time in this call ends in [0-4]:\d{2}\. The host's free plan allows one-on-one calls\.$/);
  await expect(line.getByRole('link')).toHaveCount(0);
  const first = await line.textContent();
  await expect(line).not.toHaveText(first ?? '', { timeout: 10_000 });
  await shoot(pageB, 'person-b');
});

test('the host sees B listed as graced, with Upgrade to Premium linking to /pricing', async () => {
  const line = pageH.getByTestId(`call-plan-grace-${B.user.id}`);
  await expect(line).toBeVisible({ timeout: 45_000 });
  await expect(line).toContainText(/^The call will end for Bobby .+ in [0-4]:\d{2}\. To keep them in group calls, upgrade to Premium\./);
  const link = pageH.getByTestId(`call-plan-grace-${B.user.id}-upgrade`);
  await expect(link).toHaveText('Upgrade to Premium');
  await expect(link).toHaveAttribute('href', '/pricing');
  await shoot(pageH, 'host');
});

test('A sees no grace line', async () => {
  await expect(pageA.getByTestId('call-screen')).toBeVisible();
  await expect(pageA.getByTestId(`call-plan-grace-${B.user.id}`)).toHaveCount(0);
  await expect(pageA.getByTestId(`call-plan-grace-${A.user.id}`)).toHaveCount(0);
});

test('the host sees the 90-minute notice once the call ends within 10 minutes', async () => {
  const soon = new Date(Date.now() + 9 * 60_000).toISOString();
  const { error } = await supabaseAdmin.from('chat_calls').update({ ends_at: soon }).eq('conversation_id', conv).is('ended_at', null);
  expect(error).toBeNull();
  const notice = pageH.getByTestId('call-plan-call-end');
  await expect(notice).toBeVisible({ timeout: 45_000 });
  await expect(notice).toContainText(/^Free calls end after 90 minutes\. This call ends in \d+:\d{2}\./);
  await expect(pageH.getByTestId('call-plan-call-end-upgrade')).toHaveAttribute('href', '/pricing');
});
