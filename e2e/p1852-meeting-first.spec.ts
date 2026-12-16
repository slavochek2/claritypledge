/**
 * @file p1852-meeting-first.spec.ts
 * @description P1852 in a real browser: the Chats header at 320, 375 and 1280 px (search, +, Meeting), the empty screen,
 * and "Schedule in calendar" making one real meeting whose link opens its page signed out. Screenshots for visual QA go to
 * test-results/p1852/. The calendars themselves are checked by hand (spec Risks): they need a Google or Microsoft sign-in.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { supabaseAdmin } from './helpers/supabase-admin';
import { purgeChatFor, signIn } from './helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const WIDTHS = [[320, 640], [375, 740], [1280, 800]] as const;
let fresh: TestUser;
let chatty: TestUser;

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(400); // the dialog's open animation
  await page.screenshot({ path: `test-results/p1852/${name}.png` });
};
const header = (page: Page) => page.getByTestId('chat-list');
const meetingButton = (page: Page) => header(page).getByRole('button', { name: 'Meeting', exact: true });
const background = (page: Page, name: string) =>
  header(page).getByRole('button', { name, exact: true }).evaluate((el) => getComputedStyle(el).backgroundColor);
const circlesOf = async (id: string) => {
  const { data, error } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'circle').eq('created_by', id);
  if (error) throw new Error(error.message);
  return data.map((r) => r.id as string);
};

test.beforeAll(async () => {
  test.setTimeout(120_000);
  [fresh, chatty] = await Promise.all([createTestUser({ name: 'Fresh P1852' }), createTestUser({ name: 'Chatty P1852' })]);
  const { client } = await signIn(chatty);
  const { error } = await client.rpc('circle_create');
  if (error) throw new Error(`circle_create: ${error.message}`);
});

test.afterAll(async () => {
  const ids = [fresh, chatty].filter(Boolean).map((u) => u.user.id);
  for (const id of ids) {
    const convs = await circlesOf(id);
    if (convs.length) await supabaseAdmin.from('chat_conversations').delete().in('id', convs);
  }
  await purgeChatFor(ids);
  for (const id of ids) await deleteTestUser(id);
});

test('smoke: the header fits, search can be typed, read and cleared, at every width', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setTestSession(page, chatty.email);
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await page.goto('/chats');
    await expect(header(page).locator('li[data-chat]').nth(1)).toBeVisible({ timeout: 45_000 });
    expect(await page.evaluate(() => window.innerWidth)).toBe(width);
    await expect(meetingButton(page)).toBeVisible();
    await expect(header(page).getByRole('button', { name: 'My code' })).toHaveCount(0);
    expect(await background(page, 'Meeting')).toBe('rgb(37, 99, 235)');
    await shot(page, `chats-${width}`);

    const search = header(page).getByRole('searchbox');
    await search.fill('Example');
    const clear = header(page).getByRole('button', { name: 'Clear search' });
    for (const el of [clear, meetingButton(page), header(page).getByRole('button', { name: 'New message' })]) {
      const box = (await el.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    // The whole word is readable: the field does not scroll its text.
    const fits = await search.evaluate((el: HTMLInputElement) => el.scrollWidth <= el.clientWidth);
    await shot(page, `search-${width}`);
    expect(fits, `"Example" is cut off at ${width}px`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await clear.click();
    await expect(search).toHaveValue('');
  }
  expect(errors).toEqual([]);
});

test('empty screen: New meeting is the one filled button, and both buttons open the same dialog', async ({ page }) => {
  await setTestSession(page, fresh.email);
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await page.goto('/chats');
    await expect(page.getByTestId('chats-empty')).toBeVisible({ timeout: 45_000 });
    expect(await background(page, 'New meeting')).toBe('rgb(37, 99, 235)');
    expect(await background(page, 'Meeting')).not.toBe('rgb(37, 99, 235)');
    await shot(page, `empty-${width}`);
    for (const name of ['Meeting', 'New meeting']) {
      await header(page).getByRole('button', { name, exact: true }).click();
      await expect(page.getByTestId('new-meeting-choice')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('new-meeting-choice')).toHaveCount(0);
    }
    await meetingButton(page).click();
    await shot(page, `choice-${width}`);
  }
  expect(await circlesOf(fresh.user.id)).toEqual([]); // opening the dialog creates nothing
});

test('Schedule in calendar makes one meeting, and its link opens the meeting page signed out', async ({ page, browser }) => {
  await setTestSession(page, fresh.email);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/chats');
  await header(page).getByRole('button', { name: 'New meeting', exact: true }).click({ timeout: 45_000 });
  await page.getByRole('button', { name: 'Schedule in calendar' }).click();
  const info = page.getByTestId('meeting-joining-info');
  await expect(info).toBeVisible({ timeout: 30_000 });
  const link = (await info.getByTestId('meeting-link').textContent())!;
  for (const name of ['Google Calendar', 'Outlook.com', 'Microsoft 365']) {
    const href = (await info.getByRole('link', { name }).getAttribute('href'))!;
    const p = new URL(href).searchParams;
    expect(p.get('location')).toBe(link);
    expect(p.get('text') ?? p.get('subject')).toBe("Fresh P1852's meeting");
    expect(['dates', 'startdt', 'enddt'].filter((k) => p.has(k))).toEqual([]);
  }
  // The new chat has replaced the empty screen behind; the calendars stay.
  await expect(page.getByTestId('chats-empty')).toHaveCount(0);
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await expect(info).toBeVisible();
    await shot(page, `schedule-${width}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  expect(await circlesOf(fresh.user.id)).toHaveLength(1);

  const guest = await browser.newContext();
  const g = await guest.newPage();
  await g.goto(new URL(link).pathname);
  await expect(g.getByRole('link', { name: /sign in|log in|create/i }).or(g.getByRole('button', { name: /sign in|log in|create/i })).first()).toBeVisible({ timeout: 30_000 });
  await shot(g, 'guest-signed-out');
  await guest.close();
});
