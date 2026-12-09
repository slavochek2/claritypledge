/**
 * @file p1805-call-too-many.spec.ts
 * @description P1805 S4 in real Chromium against TEST: a ring refused for too many tries counts down to when calling
 * again works, then offers Call again next to Close, and Call again rings. The five unanswered rings that make the
 * refusal are seeded, the oldest timed to leave the 15-minute window about 40 s after the ring, so the wait is short.
 * No engine room is made (a ring makes none, and the ring is cancelled). Screenshots go to test-results/p1805-shots
 * (git-ignored), at 1280, 375 and 320 widths, waiting and ready.
 *
 * Run: npx playwright test --project=chromium e2e/p1805-call-too-many.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks (as e2e/p1711-chat-calls.spec.ts).
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { signIn, RUN } from './helpers/test-chat';
import { CALL_SCREEN_COPY } from '../src/app/pages/chat/call/call-screen-copy';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1805-shots';
const WIDTHS = [[1280, 800], [375, 700], [320, 700]] as const;

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
const pageErrors: string[] = [];

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1805-call-too-many: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `TooManyA ${RUN}` });
  B = await createTestUser({ name: `TooManyB ${RUN}` });
  org = await createTestOrganization({ name: `Too many org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  const sa = await signIn(A);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  conv = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (e3) throw new Error(`allow: ${e3.message}`);
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  const failures: string[] = [];
  const step = async (name: string, q: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await q;
    if (error) failures.push(`${name}: ${error.message}`);
  };
  if (conv) {
    await step('calls', supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv));
    await step('dm chat', supabaseAdmin.from('chat_conversations').delete().eq('id', conv));
  }
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (ids.length) await step('allow list', supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  if (org) {
    const id = org.id;
    await step('org chat', supabaseAdmin.from('chat_conversations').delete().eq('org_id', id));
    await step('org', supabaseAdmin.from('organization').delete().eq('id', id));
  }
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id);
  if (failures.length) throw new Error(`p1805 cleanup failed at: ${failures.join('; ')}`);
});

/** Five unanswered rings by A in the chat, the oldest leaving the 15-minute window `leavesInS` seconds from now. */
async function seedUnanswered(leavesInS: number) {
  const oldest = Date.now() - 15 * 60_000 + leavesInS * 1000;
  const rows = [0, 1, 2, 3, 4].map((i) => {
    const start = oldest + i * 60_000;
    const at = (ms: number) => new Date(start + ms).toISOString();
    return {
      conversation_id: conv, started_by: A.user.id, started_at: at(0), ends_at: at(3_600_000), ring_until: at(45_000),
      ended_at: at(20_000), end_reason: 'cancelled',
    };
  });
  const { error } = await supabaseAdmin.from('chat_calls').insert(rows);
  if (error) throw new Error(`seed rings: ${error.message}`);
}

const screen = (p: Page) => p.getByTestId('call-screen');
const message = (p: Page) => p.getByTestId('call-screen-message');

/** At each width: the screen fits (no sideways scroll), its buttons sit inside the window, and a screenshot is kept. */
async function shootAll(page: Page, state: string, buttons: string[]) {
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
    await expect(screen(page)).toHaveAttribute('data-mode', 'refused');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${width}`).toBe(true);
    for (const id of buttons) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, `${id} at ${width}`).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 0.5);
      expect(box!.y + box!.height).toBeLessThanOrEqual(height + 0.5);
      expect(box!.height, `${id} is a 40px touch target`).toBeGreaterThanOrEqual(40);
    }
    await page.screenshot({ path: `${SHOTS}/${state}-${width}.png` });
  }
}

test('a refused ring counts down, then offers Call again next to Close, and Call again rings', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  await setTestSession(page, A.email);
  await page.goto(`/chats/c/${conv}`);
  await expect(page.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });

  await seedUnanswered(40);
  await page.getByTestId('chat-call-control').click();
  await expect(screen(page)).toHaveAttribute('data-mode', 'refused', { timeout: 30_000 });
  // Waiting: the countdown in m:ss, Close only.
  // About 0:40 by construction; any m:ss is accepted, so a few seconds of clock difference with the server cannot fail it.
  await expect(message(page)).toHaveText(/^Too many calls in a few minutes\. You can call again in \d+:\d{2}\.$/);
  // Only the reason is announced; the countdown is a timer (not read out each second).
  await expect(page.getByRole('alert').filter({ hasText: 'Too many calls' })).toHaveText('Too many calls in a few minutes.');
  await expect(page.getByTestId('call-screen-timer')).toHaveAttribute('role', 'timer');
  const first = await message(page).textContent();
  await expect(page.getByTestId('call-again')).toHaveCount(0);
  await expect(page.getByTestId('call-close')).toBeVisible();
  await shootAll(page, 'waiting', ['call-close']);
  // The countdown moves.
  await expect(message(page)).not.toHaveText(first ?? '', { timeout: 5_000 });

  // Ready: the message says so, and Call again sits next to Close.
  await expect(message(page)).toHaveText(CALL_SCREEN_COPY.tooManyReady, { timeout: 60_000 });
  await expect(page.getByTestId('call-again')).toBeVisible();
  await expect(page.getByTestId('call-close')).toBeVisible();
  await shootAll(page, 'ready', ['call-again', 'call-close']);

  // Call again rings once: the oldest ring has left the window, so the server lets it through.
  await page.getByTestId('call-again').click();
  await expect(screen(page)).toHaveAttribute('data-mode', 'ringing', { timeout: 30_000 });
  const { count } = await supabaseAdmin.from('chat_calls').select('id', { count: 'exact', head: true })
    .eq('conversation_id', conv).is('ended_at', null);
  expect(count, 'exactly one ringing call').toBe(1);
  await page.getByTestId('call-cancel').click();
  await expect(screen(page)).toHaveCount(0, { timeout: 15_000 });
  expect(pageErrors).toEqual([]);
  await context.close();
});
