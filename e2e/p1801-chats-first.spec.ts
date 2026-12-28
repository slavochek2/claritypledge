/**
 * P1801 — signed in, Chats is the first tab and where "/" lands; Home becomes Feed, second.
 *
 * Signed in: "/" (query and hash kept) lands on /chats; the phone bar is Chats · Feed · Events · Artifacts
 * (+ You) with a newspaper on Feed; the desktop sidebar is Chats · Feed · Events · Artifacts · My Profile;
 * a person with no chat besides their mirror sees the empty Chats screen, whose one action is New meeting (P1852).
 * Signed out: "/" lands on the feed; /chats and a chat link go to log in, with the way back (P1946).
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { purgeChatFor } from './helpers/test-chat';

let member: TestUser;

test.beforeAll(async () => {
  member = await createTestUser({ name: 'P1801 Member' });
  await purgeChatFor([member.id]);
});

test.afterAll(async () => {
  if (member) {
    await purgeChatFor([member.id]);
    await deleteTestUser(member.id);
  }
});

const tabLabels = (page: Page) =>
  page.locator('[data-nav="bottom"]').locator('a span.text-xs, [data-testid="bottom-nav-me"] span.text-xs').allTextContents();

test('smoke: signed in, "/" lands on Chats with its query and hash, and no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setTestSession(page, member.email);
  await page.goto('/?utm_source=p1801#top');
  await expect(page).toHaveURL(/\/chats\?utm_source=p1801#top$/, { timeout: 20_000 });
  await expect(page.getByTestId('chat-list')).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone 375: the bar is Chats · Feed · Events · Artifacts · You, Feed with a newspaper', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await setTestSession(page, member.email);
  await page.goto('/chats');
  await expect(page.getByTestId('bottom-nav-me')).toBeVisible({ timeout: 20_000 });
  expect((await tabLabels(page)).map((l) => l.trim()).filter(Boolean)).toEqual(['Chats', 'Feed', 'Events', 'Artifacts', 'You']);
  const feed = page.locator('[data-nav="bottom"]').getByRole('link', { name: 'Feed', exact: true });
  await expect(feed).toHaveAttribute('href', '/feed');
  await expect(feed.locator('svg.lucide-newspaper')).toHaveCount(1);
});

test('desktop 1280: the sidebar is Chats · Feed · Events · Artifacts · My Profile', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setTestSession(page, member.email);
  await page.goto('/chats');
  const menu = page.locator('[data-nav="sidebar"]').getByRole('list', { name: 'Menu' });
  await expect(menu.getByRole('link', { name: 'My Profile' })).toBeVisible({ timeout: 20_000 });
  const labels = (await menu.locator('li').allTextContents()).map((l) => l.trim());
  expect(labels).toEqual(['Chats', 'Feed', 'Events', 'Artifacts', 'My Profile']);
});

test('no chats yet: Inbox shows the empty Chats screen with New meeting as its one action; + opens New message', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await setTestSession(page, member.email);
  await page.goto('/');
  await expect(page).toHaveURL(/\/chats$/, { timeout: 20_000 });
  const empty = page.getByTestId('chats-empty');
  await expect(empty).toContainText('Your chats will show here', { timeout: 20_000 });
  await expect(empty.locator('button, a')).toHaveText(['New meeting']);
  await page.getByRole('button', { name: 'New message' }).click();
  await expect(page.getByRole('dialog', { name: 'New message' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'New message' })).toHaveCount(0);
});

test('signed in, /feed is the feed and /home goes to /chats', async ({ page }) => {
  await setTestSession(page, member.email);
  await page.goto('/feed');
  await expect(page).toHaveURL(/\/feed$/);
  await page.goto('/home');
  await expect(page).toHaveURL(/\/chats$/, { timeout: 20_000 });
});

// Screenshots for the /dev visual QA pass and the founder's copy/icon look; off unless P1801_SHOT_DIR is set.
const SHOT_DIR = process.env.P1801_SHOT_DIR;
test('QA shots: empty Chats and the Feed tab at 1280, 768, 390, 375 and 320', async ({ page }) => {
  test.skip(!SHOT_DIR, 'set P1801_SHOT_DIR to take screenshots');
  test.setTimeout(120_000);
  await setTestSession(page, member.email);
  for (const [w, h] of [[1280, 800], [768, 1024], [390, 844], [375, 812], [320, 640]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/');
    await expect(page.getByTestId('chats-empty')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${w}`).toBe(true);
    await page.screenshot({ path: `${SHOT_DIR}/chats-empty-${w}.png` });
    await page.goto('/feed');
    await expect(page.getByRole('heading', { name: /^feed$/i, level: 1 })).toBeAttached({ timeout: 20_000 });
    await page.screenshot({ path: `${SHOT_DIR}/feed-${w}.png` });
  }
});

test('signed out, "/" lands on the feed; /chats and a chat link go to log in with the way back (P1946)', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/feed$/, { timeout: 20_000 });
  await page.goto('/chats');
  await expect(page).toHaveURL(/\/login\?redirect=%2Fchats$/, { timeout: 20_000 });
  await page.goto('/chats/c/00000000-0000-4000-8000-000000000000');
  await expect(page).toHaveURL(/\/login\?redirect=%2Fchats%2Fc%2F00000000-0000-4000-8000-000000000000$/, { timeout: 20_000 });
});
