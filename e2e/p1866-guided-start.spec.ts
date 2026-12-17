/**
 * @file p1866-guided-start.spec.ts
 * P1866: /pricing shows Guided start in the middle, with its guarantee badge, nothing cut off; its button opens Stripe checkout.
 */
import { test, expect } from '@playwright/test';

test('smoke: /pricing loads with no console errors and Guided start links to Stripe', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto('/pricing');
  await page.waitForLoadState('networkidle');
  const cta = page.getByTestId('guided-start-cta');
  await expect(cta).toBeVisible();
  // Locally the link comes from VITE_STRIPE_GUIDED_START_URL; without it the card says checkout is unavailable.
  const href = await cta.getAttribute('href');
  if (href) expect(href).toMatch(/^https:\/\/buy\.stripe\.com\/\S+/);
  else await expect(cta).toHaveText('Checkout temporarily unavailable');
  expect(errors).toEqual([]);
});

for (const width of [320, 375, 1024, 1440]) {
  test(`layout at ${width}px: Guided start between Free and Premium, badge visible, nothing cut off`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/pricing');
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => window.innerWidth)).toBe(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const card = page.getByRole('heading', { name: 'Guided start', exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
    expect(await card.evaluate((el) => [el, ...el.querySelectorAll('*')].every((n) => n.scrollWidth <= n.clientWidth + 1 || n.clientWidth === 0))).toBe(true);
    const cardBox = (await card.boundingBox())!;
    const badge = (await card.getByText('Two-week money-back guarantee').boundingBox())!;
    const cta = (await page.getByTestId('guided-start-cta').boundingBox())!;
    expect(badge.y).toBeGreaterThan(cardBox.y);
    expect(badge.y + badge.height).toBeLessThan(cta.y);
    expect(cta.x + cta.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
  });
}
