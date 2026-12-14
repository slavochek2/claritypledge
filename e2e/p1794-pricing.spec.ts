/**
 * @file p1794-pricing.spec.ts
 * P1794: three-plan /pricing page. Layout at four widths, the signed-in return from sign-in,
 * the preserved old offer page under /tree, and the post-checkout thank-you line.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

const WIDTHS = [320, 375, 1024, 1440];

async function headingBoxes(page: Page) {
  const boxes = [];
  for (const name of ['Free', 'Premium', 'Custom']) {
    const box = await page.getByRole('heading', { name, exact: true }).boundingBox();
    expect(box, `heading ${name} has a box`).not.toBeNull();
    boxes.push(box!);
  }
  return boxes;
}

for (const width of WIDTHS) {
  test(`layout at ${width}px: no horizontal scroll, cards in order`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/pricing');
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => window.innerWidth)).toBe(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const [free, sub, custom] = await headingBoxes(page);
    if (width >= 1024) {
      expect(free.x).toBeLessThan(sub.x);
      expect(sub.x).toBeLessThan(custom.x);
      // P1841: the line under Subscribe must not lift that button out of the row, on either period.
      for (const period of [/^Monthly/, /^Yearly/]) {
        await page.getByRole('button', { name: period }).click();
        const tops = await Promise.all(
          ['plan-free-cta', 'plan-subscription-cta', 'plan-custom-cta'].map(async (id) => (await page.getByTestId(id).boundingBox())!.y),
        );
        expect(Math.max(...tops) - Math.min(...tops), `button tops ${tops}`).toBeLessThan(1);
      }
    } else {
      expect(free.y).toBeLessThan(sub.y);
      expect(sub.y).toBeLessThan(custom.y);
    }
  });
}

test.describe('signed-in return', () => {
  let user: TestUser;
  test.beforeAll(async () => { user = await createTestUser({ name: 'P1794 Buyer' }); });
  test.afterAll(async () => { if (user?.user?.id) await deleteTestUser(user.user.id); });

  test('login with redirect lands on /pricing?period=yearly with Yearly selected', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.goto('/login?redirect=%2Fpricing%3Fperiod%3Dyearly');
    await expect(page).toHaveURL(/\/pricing\?period=yearly/);
    await expect(page.getByRole('button', { name: /^Yearly/ })).toHaveAttribute('aria-pressed', 'true');
    // P1841: the real my_plan() answer for a new account marks Free and leaves Subscribe in place.
    await expect(page.getByText('Your plan', { exact: true })).toHaveCount(1);
    await expect(page.getByTestId('plan-free-cta')).toHaveText('Open chats');
    await expect(page.getByTestId('plan-subscription-cta')).toBeEnabled();
  });
});

test('/tree/pricing-champions-program keeps the old offer page', async ({ page }) => {
  await page.goto('/tree/pricing-champions-program');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'Clarity Champions Program', exact: true }).first()).toBeVisible();
});

test('/pricing?subscribed=1 shows the thank-you line', async ({ page }) => {
  await page.goto('/pricing?subscribed=1');
  await expect(page.getByTestId('pricing-subscribed')).toBeVisible();
});
