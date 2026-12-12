/**
 * @file p1800-new-group.spec.ts
 * @description P1800: the browser flow for "New group" from Chats: + > New group > name > Next > pick two people
 * (chips) > Create > the group opens with its name and "added" system lines; the host's menu (Rename, Add people,
 * Invite link with a QR, Members with Remove, Leave group). Screenshots at four widths.
 */
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { supabaseAdmin } from './helpers/supabase-admin';
import { purgeChatFor, RUN } from './helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const SHOTS = process.env.P1800_SHOTS_DIR ?? 'test-results/p1800-shots';
const WIDTHS: Array<[number, number]> = [[1280, 800], [768, 1024], [390, 844], [320, 700]];

let C: TestUser; let P1: TestUser; let P2: TestUser;
const made: string[] = [];
const first1 = `Pone${RUN}`;
const first2 = `Ptwo${RUN}`;

async function dm(a: TestUser, b: TestUser) {
  const [lo, hi] = a.user.id < b.user.id ? [a.user.id, b.user.id] : [b.user.id, a.user.id];
  const { data, error } = await supabaseAdmin.from('chat_conversations')
    .insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: a.user.id }).select('id').single();
  if (error || !data) throw new Error(`insert dm: ${error?.message}`);
  made.push((data as { id: string }).id);
}

test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  C = await createTestUser({ name: `Cree${RUN} Tester` });
  P1 = await createTestUser({ name: `${first1} Tester` });
  P2 = await createTestUser({ name: `${first2} Tester` });
  await dm(C, P1); await dm(C, P2);
});

test.afterAll(async () => {
  const ids = [C, P1, P2].filter(Boolean).map((u) => u.user.id);
  await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
  if (made.length) await purgeChatFor([], made);
  if (ids.length) await purgeChatFor(ids);
  for (const u of [C, P1, P2]) if (u) await deleteTestUser(u.user.id);
});

async function sized(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  expect(page.viewportSize()).toEqual({ width: w, height: h });
  expect(await page.evaluate(() => window.innerWidth)).toBe(w);
}
const shot = (page: Page, state: string, w: number) =>
  page.screenshot({ path: `${SHOTS}/p1800-${state}-${w}.png` });

test('smoke: page loads and has no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await setTestSession(page, C.email);
  await page.goto('/chats');
  await expect(page.getByRole('button', { name: 'New message' })).toBeVisible({ timeout: 30_000 });
  expect(errors.filter((e) => !/favicon|Failed to load resource/i.test(e))).toEqual([]);
});

test('create a group, host menu, and screenshots at four widths', async ({ page }) => {
  await setTestSession(page, C.email);
  await page.goto('/chats');
  let n = 0;
  for (const [w, h] of WIDTHS) {
    await sized(page, w, h);
    const name = n === 0 ? 'Hiking' : `Hiking ${w}`;
    // (a) + menu with New group row
    await page.getByRole('button', { name: 'New message' }).click();
    const row = page.getByRole('button', { name: 'New group' });
    await expect(row).toBeVisible();
    await shot(page, 'plus-menu', w);
    await row.click();
    const dlg = page.getByTestId('new-group');
    await dlg.getByLabel('Group name (optional)').fill(name);
    await dlg.getByRole('button', { name: 'Next' }).click();
    await expect(dlg.getByRole('heading', { name: 'Add people' }).or(dlg.getByText('Add people').first())).toBeVisible();
    await expect(dlg.getByRole('button', { name: 'Create' })).toHaveCount(0);
    for (const f of [first1, first2]) {
      await dlg.getByLabel('Search people').fill(f);
      const box = dlg.getByRole('checkbox', { name: new RegExp(f) });
      try { await expect(box).toBeVisible({ timeout: 15_000 }); } catch (e) {
        console.log(`DIAG dialog text for ${f}: ${(await dlg.innerText()).replace(/\n+/g, ' | ')}`);
        throw e;
      }
      await box.check({ timeout: 10_000 });
    }
    await dlg.getByLabel('Search people').fill('');
    await expect(page.getByTestId('group-chip')).toHaveCount(2);
    await shot(page, 'add-people', w);
    await dlg.getByRole('button', { name: 'Create' }).click();
    // P1837: the invite sheet opens by itself over the new chat; close it to reach the chat and its menu.
    await expect(page.getByTestId('group-link-qr')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('group-link-qr')).toBeHidden();
    await expect(page.getByTestId('conversation')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(page.getByTestId('circle-event-line').filter({ hasText: /added/ }).first()).toBeVisible();
    await shot(page, 'group-chat', w);
    // (d) host menu
    await page.getByRole('button', { name: 'More' }).click();
    for (const l of ['Rename', 'Add people', 'Invite link', 'Members', 'Leave group']) {
      await expect(page.getByRole('menuitem', { name: l })).toBeVisible();
    }
    await shot(page, 'host-menu', w);
    if (n === 0) {
      await page.getByRole('menuitem', { name: 'Invite link' }).click();
      await expect(page.getByTestId('group-link-qr').locator('svg, canvas').first()).toBeVisible({ timeout: 20_000 });
      await page.keyboard.press('Escape');
      // Wait for the dialog's close (and focus return) before reopening the menu: clicking during it is swallowed.
      await expect(page.getByTestId('group-link-qr')).toBeHidden();
      await expect(async () => {
        await page.getByRole('button', { name: 'More' }).click();
        // Click inside the retry: the closing dialog's focus return can also close a menu that just opened.
        await page.getByRole('menuitem', { name: 'Members' }).click({ timeout: 2_000 });
      }).toPass({ timeout: 20_000 });
      const members = page.getByTestId('group-members');
      await expect(members.getByRole('button', { name: new RegExp(`Remove ${first1}`) })).toBeVisible({ timeout: 20_000 });
      await page.keyboard.press('Escape');
    } else {
      await page.keyboard.press('Escape');
    }
    n++;
    await page.goto('/chats');
  }
});
