/**
 * @file p1810-mute-alerts.spec.ts
 * @description P1810 in a real browser on the real backend: opening Clarity records a visit (the alert gap resets), and a chat's
 * "Mute alerts" item in the conversation header and in the list row writes and removes the person's mute row, surviving a reload.
 * P1810_SHOT_DIR also takes the review screenshots (open menu at 1280, 768, 390 and 320).
 */
import { test, expect as baseExpect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from './helpers/test-organization';
import { supabaseAdmin } from './helpers/supabase-admin';
import { purgeChatFor, signIn, ok } from './helpers/test-chat';

const SHOT_DIR = process.env.P1810_SHOT_DIR ?? '';
const expect = baseExpect.configure({ timeout: 30_000 });
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

let a: TestUser;
let b: TestUser;
let org: TestOrganization;
let dm: string;

const muteRows = async (): Promise<number> => {
  const { count, error } = await supabaseAdmin
    .from('chat_alert_mutes')
    .select('conversation_id', { count: 'exact', head: true })
    .eq('profile_id', a.user.id)
    .eq('conversation_id', dm);
  if (error) throw new Error(error.message);
  return count ?? 0;
};

const openHeaderMenu = async (page: Page) => {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  return page.getByRole('menu');
};

test.beforeAll(async () => {
  a = await createTestUser({ name: 'P1810 Asha' });
  b = await createTestUser({ name: 'P1810 Ben' });
  org = await createTestOrganization({ name: `P1810 org ${Date.now()}` });
  await createTestMembership(org.id, a.user.id);
  await createTestMembership(org.id, b.user.id);
  const sA = await signIn(a);
  dm = await ok<string>(sA.client.rpc('start_dm', { p_other: b.user.id }), 'start dm');
  const { error } = await supabaseAdmin.from('chat_messages').insert({ conversation_id: dm, author_id: b.user.id, body: 'Hi Asha, are you coming on Saturday?' });
  if (error) throw new Error(error.message);
});

test.afterAll(async () => {
  if (dm) await purgeChatFor([a.user.id, b.user.id], [dm]);
  if (a) await deleteTestUser(a.user.id).catch(() => {});
  if (b) await deleteTestUser(b.user.id).catch(() => {});
  if (org) await deleteTestOrganization(org.id);
});

test('smoke: a signed-in load records a visit, with no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setTestSession(page, a.email);
  await page.goto('/chats');
  await expect(page.getByTestId('chat-list')).toBeVisible();
  await expect.poll(async () => {
    const { data } = await supabaseAdmin.from('message_alert_state').select('last_visit_at').eq('profile_id', a.user.id).maybeSingle();
    return data?.last_visit_at ?? null;
  }).not.toBeNull();
  expect(errors).toEqual([]);
});

test('header menu: Mute alerts writes the row, survives a reload as Unmute alerts, and Unmute removes it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setTestSession(page, a.email);
  await page.goto(`/chats/c/${dm}`);
  let menu = await openHeaderMenu(page);
  const items = menu.getByRole('menuitem');
  await expect(items.filter({ hasText: 'Archive' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Mute alerts' })).toBeVisible();
  await expect(menu).toHaveCSS('opacity', '1');
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/header-menu-1280.png` });
  await menu.getByRole('menuitem', { name: 'Mute alerts' }).click();
  await expect.poll(muteRows).toBe(1);

  await page.reload();
  menu = await openHeaderMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Unmute alerts' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Unmute alerts' }).click();
  await expect.poll(muteRows).toBe(0);
});

test('list row menu offers the same item', async ({ page }) => {
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await setTestSession(page, a.email);
    await page.goto('/chats');
    const actions = page.getByRole('button', { name: /^Actions for / }).first();
    await expect(actions).toBeVisible();
    await actions.click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Mute alerts' })).toBeVisible();
    await expect(menu).toHaveCSS('opacity', '1'); // the open animation has finished
    if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/row-menu-${width}.png` });
    await page.keyboard.press('Escape');
  }
});
