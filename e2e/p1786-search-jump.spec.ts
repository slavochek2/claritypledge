/**
 * @file p1786-search-jump.spec.ts
 * @description P1786 in a real browser on the real backend: opening a chat on a message far older than the first page
 * (?m=<id>, as a search hit does) pages back, scrolls to it and highlights it. P1786_SHOT_DIR takes a screenshot.
 */
import { test, expect as baseExpect } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from './helpers/test-organization';
import { supabaseAdmin } from './helpers/supabase-admin';
import { purgeChatFor, signIn, ok } from './helpers/test-chat';

const SHOT_DIR = process.env.P1786_SHOT_DIR ?? '';
const expect = baseExpect.configure({ timeout: 30_000 });
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

let a: TestUser;
let b: TestUser;
let org: TestOrganization;
let dm: string;
let oldestId: string;

test.beforeAll(async () => {
  a = await createTestUser({ name: 'P1786 Asha' });
  b = await createTestUser({ name: 'P1786 Ben' });
  org = await createTestOrganization({ name: `P1786 org ${Date.now()}` });
  await createTestMembership(org.id, a.user.id);
  await createTestMembership(org.id, b.user.id);
  const sA = await signIn(a);
  dm = await ok<string>(sA.client.rpc('start_dm', { p_other: b.user.id }), 'start dm');
  // 120 messages, one second apart: the first page (50) does not hold the oldest.
  const start = Date.now() - 3_600_000;
  const rows = Array.from({ length: 120 }, (_, i) => ({
    conversation_id: dm, author_id: i % 2 ? b.user.id : a.user.id, body: `p1786 message ${i + 1}`, kind: 'message',
    created_at: new Date(start + i * 1000).toISOString(),
  }));
  const { data, error } = await supabaseAdmin.from('chat_messages').insert(rows).select('id, body');
  if (error) throw new Error(error.message);
  oldestId = data!.find((r) => r.body === 'p1786 message 1')!.id as string;
});

test.afterAll(async () => {
  await purgeChatFor([a.user.id, b.user.id], [dm]);
  await deleteTestUser(a.user.id).catch(() => {});
  await deleteTestUser(b.user.id).catch(() => {});
  await deleteTestOrganization(org.id);
});

test('opening a chat on a message older than the first page lands on it and highlights it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await setTestSession(page, a.email);
  await page.goto(`/chats/c/${dm}?m=${oldestId}`);
  const row = page.locator(`[data-msg="${oldestId}"]`);
  await expect(row).toBeVisible();
  await expect(row).toBeInViewport();
  await expect(row.locator('.bg-blue-50').first()).toBeVisible();
  await expect(page.getByText("That message isn't loaded")).toHaveCount(0);
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/p1786-jump-desktop.png` });
  await ctx.close();
});
