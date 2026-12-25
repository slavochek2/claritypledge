/**
 * @file p1866-guided-start.spec.ts
 * P1866: /pricing shows Guided start, with its guarantee badge, nothing cut off; its button leads through sign-in to checkout.
 */
import { test, expect } from '@playwright/test';

test('smoke: /pricing loads with no console errors and Guided start leads to sign-in', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto('/pricing');
  await page.waitForLoadState('networkidle');
  const cta = page.getByTestId('guided-start-cta');
  await expect(cta).toBeVisible();
  // Signed out, the buyer signs in first (P1894); buying it is in p1822-checkout.spec.ts.
  await expect(cta).toHaveAttribute('href', /^\/login\?redirect=.*checkout%3Dguided_start$/);
  expect(errors).toEqual([]);
});

for (const width of [320, 375, 1024, 1440]) {
  test(`layout at ${width}px: Guided start (P1894), badge visible, nothing cut off`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/pricing');
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => window.innerWidth)).toBe(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const card = page.getByRole('heading', { name: 'Guided start', exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
    // Screen-reader-only text is one pixel wide by design, so it always "overflows"; it is not something a person sees cut off.
    expect(await card.evaluate((el) => [el, ...el.querySelectorAll('*')]
      .filter((n) => !n.closest('.sr-only') && n.clientWidth !== 0 && n.scrollWidth > n.clientWidth + 1)
      .map((n) => n.textContent))).toEqual([]);
    const cardBox = (await card.boundingBox())!;
    const badge = (await card.getByText('100% money-back guarantee').boundingBox())!;
    const cta = (await page.getByTestId('guided-start-cta').boundingBox())!;
    expect(badge.y).toBeGreaterThan(cardBox.y);
    expect(badge.y + badge.height).toBeLessThan(cta.y);
    expect(cta.x + cta.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
  });
}
