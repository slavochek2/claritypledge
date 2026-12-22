/**
 * @file p1837-group-polish.spec.ts
 * @description P1837: the group screens a person sees after New group, at desktop, 390px and 320px: long names wrap in
 * the chips, a focus ring on the checkboxes, the invite sheet after Create, the people icon in the header, Members
 * count and Creator, progress on Rename and Remove, and Leave naming the group. Screenshots of every state.
 */
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { supabaseAdmin } from './helpers/supabase-admin';
import { purgeChatFor, RUN } from './helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const SHOTS = process.env.P1837_SHOTS_DIR ?? 'test-results/p1837-shots';
const WIDTHS: Array<[number, number]> = [[1280, 800], [390, 844], [320, 700]];
const long1 = `Pone${RUN}`;
const first2 = `Ptwo${RUN}`;

let C: TestUser; let P1: TestUser; let P2: TestUser;
const made: string[] = [];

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
  P1 = await createTestUser({ name: `${long1} Maximiliana Wolfeschlegelsteinhausen Featherstonehaugh` });
  P2 = await createTestUser({ name: `${first2} Tester` });
  await dm(C, P1); await dm(C, P2);
});

test.afterAll(async () => {
  const ids = [C, P1, P2].filter(Boolean).map((u) => u.user.id);
  if (ids.length) await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
  if (made.length) await purgeChatFor([], made);
  if (ids.length) await purgeChatFor(ids);
  for (const u of [C, P1, P2]) if (u) await deleteTestUser(u.user.id);
});

/** Screenshot once every finite animation (dialog fades) is over; a spinner never ends, so it is left out. */
async function shot(page: Page, state: string, w: number) {
  await page.waitForFunction(() => document.getAnimations().every((a) =>
    a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
  await page.screenshot({ path: `${SHOTS}/${state}-${w}.png` });
}

/** The open confirmation's title text never runs under its X. */
async function titleClearsClose(page: Page, title: string) {
  const overlap = await page.getByRole('heading', { name: title }).evaluate((h) => {
    const x = h.closest('[role=dialog],[role=alertdialog]')!.querySelector('button:has(.sr-only)')!.getBoundingClientRect();
    const r = document.createRange();
    r.selectNodeContents(h);
    return [...r.getClientRects()].some((t) => t.right > x.left && t.left < x.right && t.bottom > x.top && t.top < x.bottom);
  });
  expect(overlap).toBe(false);
}

/** Open the menu and choose an item, retrying both: a dialog still closing can swallow the click or close the menu. */
async function menuItem(page: Page, name: string) {
  await expect(async () => {
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name }).click({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

/** Hold matching server calls for two seconds so the progress state can be seen; returns the calls made. */
async function hold(page: Page, pattern: RegExp) {
  const calls: string[] = [];
  await page.route(pattern, async (route) => {
    if (route.request().method() !== 'OPTIONS') {
      calls.push(route.request().url());
      await new Promise((r) => setTimeout(r, 2_000));
    }
    await route.continue();
  });
  return calls;
}

for (const [w, h] of WIDTHS) {
  test(`group polish at ${w}px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await setTestSession(page, C.email);
    await page.goto('/chats');
    expect(await page.evaluate(() => window.innerWidth)).toBe(w);
    const name = `Polish ${w}`;
    await page.getByRole('button', { name: 'New message' }).click();
    await page.getByRole('button', { name: 'New group' }).click();
    const dlg = page.getByTestId('new-group');
    await dlg.getByLabel('Group name (optional)').fill(name);
    await dlg.getByRole('button', { name: 'Next' }).click();
    for (const f of [long1, first2]) {
      await dlg.getByLabel('Search people').fill(f);
      await dlg.getByRole('checkbox', { name: new RegExp(f) }).check({ timeout: 20_000 });
    }
    await dlg.getByLabel('Search people').fill('');
    // The long name is readable in full, inside its chip.
    const chip = page.getByTestId('group-chip').filter({ hasText: long1 });
    const label = chip.locator('span').first();
    expect(await label.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    // Tab reaches a checkbox and shows a ring.
    await dlg.getByLabel('Search people').focus();
    await page.keyboard.press('Tab');
    const focused = page.locator('input[type=checkbox]:focus');
    await expect(focused).toHaveCount(1);
    expect(await focused.evaluate((e) => getComputedStyle(e).boxShadow)).toMatch(/29, 78, 216|oklch|rgb/);
    await shot(page, '1-picker', w);

    await dlg.getByRole('button', { name: 'Create' }).click();
    // The invite sheet opens by itself over the new chat, and closes for good.
    const qr = page.getByTestId('group-link-qr');
    await expect(qr.locator('svg, canvas').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, '2-invite', w);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(qr).toBeHidden();
    await page.reload();
    await expect(page.getByRole('heading', { name })).toBeVisible({ timeout: 30_000 });
    await expect(qr).toBeHidden();
    await expect(page.getByTestId('circle-event-line').first()).toBeVisible({ timeout: 20_000 });
    await shot(page, '3-chat', w);

    await menuItem(page, 'Members');
    const members = page.getByTestId('group-members');
    await expect(members.getByRole('heading', { name: 'Members · 3', exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(members.getByTestId('group-member').filter({ hasText: `Cree${RUN}` })).toContainText('Creator');
    const creator = members.getByText('Creator', { exact: true });
    await expect(creator).toHaveCount(1);
    // The label is inside the dialog and not clipped by the truncating name.
    expect(await creator.evaluate((e) => {
      const me = e.getBoundingClientRect();
      const row = e.parentElement!.getBoundingClientRect();
      return me.right <= row.right + 1 && me.width > 0;
    })).toBe(true);
    await shot(page, '4-members', w);
    // P1857 round 11, D125: the picture and the name are one link to the profile, tall enough to tap.
    const person = members.getByTestId('group-member').filter({ hasText: `${first2} Tester` }).getByRole('link');
    expect((await person.boundingBox())!.height).toBeGreaterThanOrEqual(39.5);
    await person.locator(':scope > *').first().click(); // the picture
    await expect(page).toHaveURL(/\/p\/[a-z0-9-]+$/, { timeout: 20_000 });
    await expect(members, 'the box closes as you go').toHaveCount(0);
    await expect(page.getByText(`${first2} Tester`).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
    await page.goBack();
    await expect(page.getByRole('heading', { name })).toBeVisible({ timeout: 30_000 });
    await menuItem(page, 'Members');
    await expect(members.getByRole('heading', { name: 'Members · 3', exact: true })).toBeVisible({ timeout: 20_000 });
    const removes = await hold(page, /rpc\/[a-z_]*remove/);
    await members.getByRole('button', { name: `Remove ${first2} Tester` }).click();
    await titleClearsClose(page, `Remove ${first2} Tester?`);
    const confirm = page.getByRole('button', { name: 'Remove', exact: true }).last();
    await confirm.dblclick();
    await expect(page.locator('.animate-spin').first()).toBeVisible();
    await shot(page, '5-removing', w);
    await expect(members.getByRole('heading', { name: 'Members · 2', exact: true })).toBeVisible({ timeout: 20_000 });
    expect(removes).toHaveLength(1);
    await page.keyboard.press('Escape');
    await expect(members).toBeHidden();

    // Reads after the first land late: a late read must not overwrite the typed name.
    let reads = 0;
    await page.route(/chat_conversations\?/, async (route) => {
      if (++reads > 1) await new Promise((r) => setTimeout(r, 700));
      await route.continue();
    });
    await menuItem(page, 'Rename');
    const rename = page.getByTestId('group-rename');
    const field = rename.getByLabel('Group name (optional)');
    await expect(field).toHaveValue(name);
    const renames = await hold(page, /rpc\/[a-z_]*(rename|title)/);
    await field.fill(`${name} Saturday morning mountain hiking group`);
    await page.waitForTimeout(1_000);
    await expect(field).toHaveValue(`${name} Saturday morning mountain hiking group`);
    await rename.getByRole('button', { name: 'Save' }).dblclick();
    await expect(rename.locator('.animate-spin')).toBeVisible();
    await shot(page, '6-renaming', w);
    await expect(rename).toBeHidden({ timeout: 20_000 });
    expect(renames).toHaveLength(1);

    await menuItem(page, 'Leave group');
    await expect(page.getByText(`Leave "${name} Saturday morning mountain hiking group"?`)).toBeVisible();
    await titleClearsClose(page, `Leave "${name} Saturday morning mountain hiking group"?`);
    await shot(page, '7-leave', w);
    await page.getByRole('button', { name: 'Cancel' }).click();
  });
}
