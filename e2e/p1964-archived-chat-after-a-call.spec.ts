/**
 * @file p1964-archived-chat-after-a-call.spec.ts
 * @description P1964 in a real call, nothing stubbed: a meeting I archived is in my Inbox once I am connected, from the chat's
 * own Call button and from the meeting link. Archiving it during the call sticks after I hang up.
 * Cost: one person alone in two calls, under a minute each. P1964_SHOTS_DIR=<folder> saves the pictures.
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { mkdirSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { ok, signIn, purgeChatFor } from './helpers/test-chat';

test.describe.configure({ mode: 'serial', retries: 0, timeout: 150_000 });
test.use({ permissions: ['microphone', 'camera'], launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });

let host: TestUser;
let api: Awaited<ReturnType<typeof signIn>>['client'];
let conv = '';
let code = '';

test.beforeAll(async () => {
  const url = process.env.VITE_SUPABASE_URL ?? '';
  if (!url || !isTestProjectUrl(url)) throw new Error('p1964: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  host = await createTestUser({ name: 'Hanna Host' });
  api = (await signIn(host)).client;
  const m = await ok<{ conversation_id: string; code: string }>(api.rpc('circle_create', {}), 'circle_create');
  conv = m.conversation_id;
  code = m.code;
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

/** What the server holds, read as the host. */
async function archived(): Promise<boolean> {
  const rows = await ok<Array<{ conversation_id: string; archived: boolean }>>(api.rpc('get_my_chats', {}), 'get_my_chats');
  const row = rows.find((r) => r.conversation_id === conv);
  if (!row) throw new Error('the meeting is not in the list at all');
  return row.archived;
}
const setArchived = (on: boolean) =>
  ok(api.rpc('set_chat_state', { p_conversation: conv, p_archived: on, p_manual_unread: null }), 'set_chat_state');
/** The call's own Leave, then Back to chat: a page load instead would end the call without the app's leave ever running. */
async function hangUp(page: Page) {
  await page.getByTestId('chat-call-leave').click();
  await expect(page.getByTestId('call-after-leave')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('call-left-back').click();
  await expect(page.getByTestId('call-screen')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('call-bar')).toHaveCount(0);
}
async function shot(page: Page, name: string) {
  if (!process.env.P1964_SHOTS_DIR) return;
  mkdirSync(process.env.P1964_SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: `${process.env.P1964_SHOTS_DIR}/${name}.png` });
}

test('the Call button: back in the Inbox once connected; archived during the call, it stays archived', async ({ page }) => {
  await setArchived(true);
  expect(await archived(), 'control: it starts archived').toBe(true);
  await setTestSession(page, host.email);
  await page.goto(`/chats/c/${conv}`);
  await page.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(page.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect.poll(archived, { timeout: 30_000 }).toBe(false);
  await shot(page, 'call-button-in-call');

  await setArchived(true);
  await page.waitForTimeout(5_000); // long enough for anything watching "in a call, and archived" to undo it
  expect(await archived()).toBe(true);
  await hangUp(page);
  await page.waitForTimeout(3_000);
  expect(await archived()).toBe(true);
});

test('the meeting link, with no chat list opened before: the chat is in the Inbox after the call', async ({ page }) => {
  await setArchived(true);
  expect(await archived(), 'control: it starts archived').toBe(true);
  await setTestSession(page, host.email);
  await page.goto(`/m/${code}`);
  await expect(page.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  await expect.poll(archived, { timeout: 30_000 }).toBe(false);
  await hangUp(page);
  await page.goto('/chats');
  await expect(page.locator(`[data-chat="${conv}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /^Archived/ })).toHaveCount(0);
  await shot(page, 'after-the-link-call-inbox');
});
