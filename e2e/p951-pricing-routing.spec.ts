/**
 * @file p951-pricing-routing.spec.ts
 * Routing + offer-surface regression coverage for /pricing.
 *
 * Originally P951; rewritten under P1087 (Champions ladder) and again under P1794, which
 * replaced the page with three plans: Free, Subscription, Custom offer. Guards three seams:
 *   1. /pricing loads cleanly and shows the three plans.
 *   2. /program and /offers both redirect to /pricing.
 *   3. The landing ("/") still renders no pricing cards.
 */

import { test, expect, type Page } from '@playwright/test';

test('smoke: /pricing loads with the three plans and no console errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto('/pricing');
  await page.waitForLoadState('networkidle');

  expect(consoleErrors, `Console errors on /pricing: ${consoleErrors.join(', ')}`).toHaveLength(0);
  await expect(page.getByRole('heading', { name: 'Free', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Premium', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Custom', exact: true })).toBeVisible();
  await expect(page.getByText('$83', { exact: true })).toBeVisible();
  // P1894: signed out, the Premium button always leads through sign-in and names its period.
  await expect(page.getByTestId('plan-subscription-cta')).toHaveAttribute('href', '/login?redirect=%2Fpricing%3Fperiod%3Dyearly%26checkout%3D1');
  // Guided start is sold the same way.
  await expect(page.getByTestId('guided-start-cta')).toHaveAttribute('href', '/login?redirect=%2Fpricing%3Fperiod%3Dyearly%26checkout%3Dguided_start');
});

test('/program redirects to /pricing', async ({ page }) => {
  await page.goto('/program');
  await page.waitForLoadState('networkidle');

  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole('heading', { name: 'Premium', exact: true })).toBeVisible();
});

test('/offers redirects to /pricing', async ({ page }) => {
  await page.goto('/offers');
  await page.waitForLoadState('networkidle');

  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole('heading', { name: 'Premium', exact: true })).toBeVisible();
});

test('landing ("/") still renders no pricing cards', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  await expect(page.getByRole('heading', { name: /Clarity Champions/ })).toHaveCount(0);
  await expect(page.getByText('€295')).toHaveCount(0);
});

test('the custom offer CTA opens /intro', async ({ page }) => {
  await page.goto('/pricing');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('plan-custom-cta').click();
  await expect(page).toHaveURL(/\/intro/);
});

test('the nav collapses the audience landings under "Use cases" and lists ALL of them', async ({ page }) => {
  await page.goto('/coach');
  await page.waitForLoadState('networkidle');

  // P1087: the four landings used to sit flat in the header AND self-filter, so the page
  // you were on was the one entry missing. Opening the menu FROM /coach must still list
  // /coach — that absence is the defect this guards.
  await page.getByRole('button', { name: /Use cases/i }).click();
  await expect(page.getByRole('menuitem', { name: 'For coaches' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'For builders' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'For co-founders' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'For hiring' })).toBeVisible();
});

// The header's blue button: the call link or, while an event is on, "Today's event" (P1433), which pricing hides too (P1351).
// The Custom plan's text link has the same words as the call link but no title, and belongs on the page.
const navCta = (page: Page) => page.getByTitle('Book a 15-min call').or(page.getByRole('link', { name: "Today's event" }));

test('the nav CTA is hidden on /pricing so it does not undercut the paid action', async ({ page }) => {
  await page.goto('/pricing');
  await page.waitForLoadState('networkidle');

  // A free-call CTA in the header directly above a page selling €295/month competes with
  // the thing the page exists to sell (same reasoning as P844 on event detail pages).
  await expect(navCta(page)).toHaveCount(0);

  // MOBILE too — a desktop-only assertion passed here while the mobile sandwich still
  // rendered the CTA as its FIRST item, which is exactly where it does the most damage.
  // Caught by a screenshot, not by this test, until this line was added.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: /menu/i }).first().click();
  await expect(page.locator('#mobile-navigation-menu')).toBeVisible();
  await expect(navCta(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Control: it IS present on a page that is not selling anything, so this test fails if
  // the CTA disappears globally rather than just here.
  await page.goto('/manifesto');
  await page.waitForLoadState('networkidle');
  await expect(navCta(page).first()).toBeVisible();
});

test('the mobile menu renders every public link under a labelled group, Use cases first', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/pricing');
  await page.waitForLoadState('networkidle');

  await page.getByRole('button', { name: /menu/i }).first().click();
  const menu = page.locator('#mobile-navigation-menu');
  await expect(menu).toBeVisible();

  // P1087 round 6: the founder's read of the flat list was "it's a bit of chaos". Every
  // group carries a label now — labelling only "Use cases" made the rest read as
  // leftovers. Order is asserted because the desktop dropdown renders the SAME structure:
  // if these ever diverge again, one of the two menus is wrong and nothing else would say so.
  const labels = await menu.locator('div.uppercase.tracking-wider').allTextContents();
  expect(labels.map((l) => l.trim())).toEqual(['Use cases', 'Product', 'Learn']);

  // The Partnership template link must reach the real artifact, not 404.
  await page.goto('/partner-template');
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/\/partner-template$/);
});
