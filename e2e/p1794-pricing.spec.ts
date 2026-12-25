/**
 * @file p1794-pricing.spec.ts
 * P1794: three-plan /pricing page. Layout at four widths, the signed-in return from sign-in,
 * the preserved old offer page under /tree, and the post-checkout thank-you line.
 * P1894: the paid plan is Premium, the page opens on yearly, and both periods are checked.
 */
import { test, expect, type Page } from '@playwright/test';
import { generateMagicLinkUrl, submitAndReadCallback } from './helpers/email-link';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

const WIDTHS = [320, 375, 1024, 1280, 1440];
const PERIODS = [
  { period: 'yearly', amount: '$83' },
  { period: 'monthly', amount: '$119' },
] as const;

async function headingBoxes(page: Page) {
  const boxes = [];
  for (const name of ['Free', 'Premium', 'Guided start', 'Custom']) {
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
    // P1866: Free, Premium, Guided start in a row; Custom is a strip below them.
    const [free, premium, guided, custom] = await headingBoxes(page);
    if (width >= 1024) {
      expect(free.x).toBeLessThan(premium.x);
      expect(premium.x).toBeLessThan(guided.x);
      expect(custom.y).toBeGreaterThan(guided.y);
    } else {
      expect(free.y).toBeLessThan(premium.y);
      expect(premium.y).toBeLessThan(guided.y);
      expect(guided.y).toBeLessThan(custom.y);
    }
    // P1894: the page opens on yearly; the second step is monthly.
    for (const { period, amount } of PERIODS) {
      if (period === 'monthly') await page.getByTestId('plan-period-switch').click();
      await expect(page.getByTestId('premium-price').getByText(amount, { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll, ${period}`).toBe(true);
      if (width < 1024) {
        // Stacked: each card ends before the next one starts.
        const cards = await Promise.all(['Free', 'Premium', 'Guided start', 'Custom'].map(async (name) =>
          (await page.locator('.rounded-2xl', { has: page.getByRole('heading', { name, exact: true }) }).last().boundingBox())!));
        for (let i = 1; i < cards.length; i++) expect(cards[i].y, `${period} card ${i} starts below the one before`).toBeGreaterThanOrEqual(cards[i - 1].y + cards[i - 1].height);
        continue;
      }
      // P1894: side by side, the dividers above "what is included" line up.
      const includes = page.getByTestId('plan-includes');
      await expect(includes).toHaveCount(3);
      const dividers = await Promise.all((await includes.all()).map(async (el) => (await el.boundingBox())!.y));
      expect(Math.max(...dividers) - Math.min(...dividers), `${period} divider tops ${dividers}`).toBeLessThanOrEqual(1);
      // P1841: the line under Subscribe must not lift that button out of the row.
      const tops = await Promise.all(
        ['plan-free-cta', 'guided-start-cta', 'plan-subscription-cta'].map(async (id) => (await page.getByTestId(id).boundingBox())!.y),
      );
      expect(Math.max(...tops) - Math.min(...tops), `${period} button tops ${tops}`).toBeLessThan(1);
    }
  });
}

test.describe('signed-in return', () => {
  let user: TestUser;
  test.beforeAll(async () => { user = await createTestUser({ name: 'P1794 Buyer' }); });
  test.afterAll(async () => { if (user?.user?.id) await deleteTestUser(user.user.id); });

  // P1894: yearly is also the default, so only the monthly case shows that the chosen period survives sign-in.
  for (const { period, amount } of PERIODS) {
    test(`login with redirect lands on /pricing?period=${period} with that period selected (P1894)`, async ({ page }) => {
      await setTestSession(page, user.email);
      await page.goto(`/login?redirect=%2Fpricing%3Fperiod%3D${period}`);
      await expect(page).toHaveURL(new RegExp(`/pricing\\?period=${period}`));
      await expect(page.getByText(amount, { exact: true })).toBeVisible();
      // P1841: the real my_plan() answer for a new account marks Free and leaves Subscribe in place.
      await expect(page.getByText('Your plan', { exact: true })).toHaveCount(1);
      // P1866: they already have Free, so the Free card has no button.
      await expect(page.getByTestId('plan-free-cta')).toHaveCount(0);
      await expect(page.getByTestId('plan-subscription-cta')).toBeEnabled();
      await expect(page.getByTestId('premium-price').getByText(amount, { exact: true })).toBeVisible();
    });
  }

  // The choice and the sign-in for real: signed out, monthly, Subscribe, the emailed link, and Stripe at the monthly price.
  test('a signed-out buyer who chose monthly reaches the monthly checkout after the email link (P1894)', async ({ page }) => {
    await page.goto('/pricing');
    await page.getByTestId('plan-period-switch').click();
    // As a person does: Subscribe once the card shows monthly. Pressed earlier, it opens the yearly price still on the card.
    await expect(page.getByTestId('premium-price')).toContainText('billed monthly');
    await page.getByTestId('plan-subscription-cta').click();
    await expect(page).toHaveURL(/\/login\?redirect=/);
    await page.getByRole('textbox', { name: /email/i }).fill(user.email);
    const callback = await submitAndReadCallback(page, () => page.getByRole('button', { name: /magic link/i }).click());
    await page.goto(await generateMagicLinkUrl(user.email, callback));
    // Subscribe was already pressed, so checkout opens by itself, at the monthly price.
    await page.waitForURL(/checkout\.stripe\.com/, { timeout: 45_000 });
    await expect(page.getByText('$119.00').first()).toBeVisible({ timeout: 30_000 });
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
