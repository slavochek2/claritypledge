/**
 * @file p1952-members-from-title.spec.ts
 * @description P1952: tapping a group's title opens Members; the count under the name follows adds, removals and
 * leaves in an open chat; only the host sees "Add people". Screenshots at desktop, 390px and 320px.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { supabaseAdmin } from './helpers/supabase-admin';
import { purgeChatFor, RUN } from './helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const SHOTS = process.env.P1952_SHOTS_DIR ?? 'test-results/p1952-shots';
const WIDTHS: Array<[number, number]> = [[1280, 800], [390, 844], [320, 700]];
const NAME = 'Saturday morning mountain hiking group for people who argue'.padEnd(60, '.'); // 60 characters

let H: TestUser; let M: TestUser; let N: TestUser;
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
  H = await createTestUser({ name: `Host${RUN} Tester` });
  M = await createTestUser({ name: `Memb${RUN} Tester` });
  N = await createTestUser({ name: `Newc${RUN} Tester` });
  await dm(H, M); await dm(H, N);
});

test.afterAll(async () => {
  const ids = [H, M, N].filter(Boolean).map((u) => u.user.id);
  if (ids.length) await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
  if (made.length) await purgeChatFor([], made);
  if (ids.length) await purgeChatFor(ids);
  for (const u of [H, M, N]) if (u) await deleteTestUser(u.user.id);
});

async function shot(page: Page, state: string, w: number) {
  await page.waitForFunction(() => document.getAnimations().every((a) =>
    a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
  await page.screenshot({ path: `${SHOTS}/${state}-${w}.png` });
}

async function signedIn(browser: Browser, user: TestUser, w: number, h: number) {
  const context = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await context.newPage();
  await setTestSession(page, user.email);
  return page;
}

/** Nothing in the header is pushed off the screen. */
async function headerFits(page: Page, w: number) {
  const right = await page.locator('header').filter({ has: page.getByTestId('group-title') }).evaluate((h) =>
    Math.max(...[...h.querySelectorAll('button, a')].map((e) => e.getBoundingClientRect().right)));
  expect(right).toBeLessThanOrEqual(w);
}

for (const [w, h] of WIDTHS) {
  test(`members from the title at ${w}px`, async ({ browser }) => {
    const host = await signedIn(browser, H, w, h);
    await host.goto('/chats');
    await host.getByRole('button', { name: 'New message' }).click();
    await host.getByRole('button', { name: 'New group' }).click();
    const dlg = host.getByTestId('new-group');
    await dlg.getByLabel('Group name (optional)').fill(NAME);
    await dlg.getByRole('button', { name: 'Next' }).click();
    await dlg.getByLabel('Search people').fill(`Memb${RUN}`);
    await dlg.getByRole('checkbox', { name: new RegExp(`Memb${RUN}`) }).check({ timeout: 20_000 });
    await dlg.getByRole('button', { name: 'Create' }).click();
    await expect(host.getByTestId('group-link-qr')).toBeVisible({ timeout: 30_000 });
    await host.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

    const title = host.getByTestId('group-title');
    await expect(title).toContainText('2 members', { timeout: 20_000 });
    await headerFits(host, w);
    // The count is read in full at every width; only the name is cut.
    expect(await title.getByText('2 members').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await shot(host, '1-title', w);

    const member = await signedIn(browser, M, w, h);
    await member.goto(host.url());
    const theirTitle = member.getByTestId('group-title');
    await expect(theirTitle).toContainText('2 members', { timeout: 30_000 });
    await theirTitle.click();
    await expect(member.getByTestId('group-member')).toHaveCount(2, { timeout: 20_000 });
    await expect(member.getByRole('button', { name: 'Add people' })).toHaveCount(0);
    await member.keyboard.press('Escape');
    await expect(theirTitle).toBeFocused();

    await title.focus();
    await host.keyboard.press('Enter');
    const members = host.getByTestId('group-members');
    await expect(members.getByTestId('group-member')).toHaveCount(2, { timeout: 20_000 });
    await shot(host, '2-members', w);
    await members.getByRole('button', { name: 'Add people' }).click();
    const add = host.getByTestId('add-group-people');
    await add.getByLabel('Search people').fill(`Newc${RUN}`);
    await add.getByRole('checkbox', { name: new RegExp(`Newc${RUN}`) }).check({ timeout: 20_000 });
    await shot(host, '3-add', w);
    await add.getByRole('button', { name: 'Add people' }).click();
    await expect(members.getByTestId('group-member')).toHaveCount(3, { timeout: 30_000 });
    await shot(host, '4-added', w);
    await host.keyboard.press('Escape');
    await expect(members).toBeHidden();
    await expect(title).toBeFocused();
    await expect(title).toContainText('3 members', { timeout: 20_000 });
    // The other person's open chat hears the "added" line.
    await expect(theirTitle).toContainText('3 members', { timeout: 30_000 });

    // Someone leaves while both chats are open.
    const newcomer = await signedIn(browser, N, w, h);
    await newcomer.goto(host.url());
    await expect(newcomer.getByTestId('group-title')).toContainText('3 members', { timeout: 30_000 });
    await newcomer.getByRole('button', { name: 'More' }).click();
    await newcomer.getByRole('menuitem', { name: 'Leave group' }).click();
    await newcomer.getByRole('button', { name: 'Leave group' }).click();
    await expect(title).toContainText('2 members', { timeout: 30_000 });
    await expect(theirTitle).toContainText('2 members', { timeout: 30_000 });
    for (const p of [host, member, newcomer]) await p.context().close();
  });
}
