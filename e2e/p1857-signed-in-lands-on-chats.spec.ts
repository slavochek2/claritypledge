/**
 * @file p1857-signed-in-lands-on-chats.spec.ts
 * @description P1857 round 2, R2 (founder, 2026-12-17): signed in, every way into the app lands on Chats: "/" on a cold load,
 * the page after signing in, both logos and "Open app". A link to a page still opens that page, so reloading /feed stays on
 * Feed. Signed out is unchanged. (The demo sign-in is covered by src/tests/p1762-demo-login-page.test.tsx.)
 *
 * The founder's path (reproduced first): signing in, in a fresh private window, ended on the page after signing in, whose
 * default was /feed; a reload there stays on /feed because the address names it.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { generateMagicLinkUrl, inFreshBrowser, openEmailLink, signedInUserId } from './helpers/email-link';

const CHATS = /\/chats$/;

async function signedIn(page: Page, user: TestUser, path: string) {
  await setTestSession(page, user.email);
  await page.goto(path);
}

test.describe('R2: signed in, every way in lands on Chats', () => {
  let user: TestUser;
  test.beforeAll(async () => { user = await createTestUser({ name: 'Lands On Chats' }); });
  test.afterAll(async () => { if (user) await deleteTestUser(user.user.id); });

  test('smoke: signing in by email link lands on Chats, and a reload stays there', async ({ browser, baseURL }) => {
    test.setTimeout(90_000);
    const link = await generateMagicLinkUrl(user.email, `${baseURL}/auth/callback?source=login`);
    await inFreshBrowser(browser, baseURL!, async (page) => {
      // Review round 1 (Opus): arriving on Chats straight after the session is set, the account error never shows, not
      // even for one paint while the profile loads.
      await page.addInitScript(() => {
        new MutationObserver(() => {
          if (document.querySelector('[data-page-stuck]')) (window as unknown as { sawStuck: boolean }).sawStuck = true;
        }).observe(document, { childList: true, subtree: true });
      });
      await openEmailLink(page, link);
      expect(await signedInUserId(page)).toBe(user.user.id);
      await expect(page).toHaveURL(CHATS, { timeout: 20_000 });
      await expect(page.getByTestId('chats-page').or(page.getByRole('main'))).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { sawStuck?: boolean }).sawStuck ?? false), 'account error shown').toBe(false);
      await page.reload();
      await expect(page).toHaveURL(CHATS);
    });
  });

  test('"/" on a cold load lands on Chats; a reload of /feed stays on Feed', async ({ page }) => {
    await signedIn(page, user, '/');
    await expect(page).toHaveURL(CHATS, { timeout: 20_000 });
    await page.goto('/feed');
    await page.reload();
    await expect(page).toHaveURL(/\/feed$/);
  });

  test('the app sidebar logo leads to Chats', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signedIn(page, user, '/feed');
    const logo = page.locator('nav[data-nav="sidebar"] a[aria-label="ClarityPledge"]');
    await expect(logo).toBeVisible({ timeout: 20_000 });
    await logo.click();
    await expect(page).toHaveURL(CHATS);
  });

  test('on the public website, signed in, the top bar logo and "Open app" lead to Chats', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signedIn(page, user, '/about');
    await expect(page.getByTestId('open-app').first()).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('open-app').first().click();
    await expect(page).toHaveURL(CHATS);
    await page.goto('/about');
    const logo = page.locator('nav a[aria-label="ClarityPledge"]').first();
    await expect(logo).toBeVisible({ timeout: 20_000 });
    await logo.click();
    await expect(page).toHaveURL(CHATS);
  });
});

test('signed out, "/" is unchanged: it does not open Chats', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await expect(page).not.toHaveURL(/\/chats/);
});
