/**
 * @file p1905-reproduce.spec.ts
 * @description P1905 — on a phone, the Tools sheet closes when swiped down by its handle.
 *
 * The gesture is sent as real touch events through CDP, so the browser produces the same
 * touch and pointer events a finger does. Signed out, read-only.
 */
import { test, expect, type Page } from '@playwright/test';

test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });

const sheet = (page: Page) => page.getByTestId('event-links-menu');

async function openToolsSheet(page: Page) {
  await page.goto('/stake/understanding');
  await page.getByTestId('event-links-button').filter({ visible: true }).first().tap();
  await expect(sheet(page)).toHaveAttribute('data-shape', 'sheet');
  // The sheet slides in; measure it only once it has stopped moving.
  await sheet(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
}

/** One finger, straight down from (x, y). `beforeLift` runs while the finger is still down. */
async function swipeDown(page: Page, x: number, y: number, distance: number, beforeLift?: () => Promise<void>) {
  const cdp = await page.context().newCDPSession(page);
  const steps = 12;
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + (distance * i) / steps }],
      });
      await page.waitForTimeout(16);
    }
    await beforeLift?.();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

/** The grab handle sits 16px below the sheet's top edge and is 8px tall. */
async function handlePoint(page: Page) {
  const box = (await sheet(page).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + 20, height: box.height };
}

test.describe('P1905 — phone bottom sheet swipe to close', () => {
  test('swiping the handle down closes the Tools sheet', async ({ page }) => {
    await openToolsSheet(page);
    const { x, y, height } = await handlePoint(page);

    // Control: the gesture must reach the page, or "still open" would prove nothing.
    await page.evaluate(() => {
      const w = window as unknown as { __moves: number };
      w.__moves = 0;
      document.addEventListener('touchmove', () => { w.__moves++; }, { capture: true, passive: true });
    });

    await swipeDown(page, x, y, height * 0.7);

    expect(await page.evaluate(() => (window as unknown as { __moves: number }).__moves),
      'control: the touch gesture reached the page').toBeGreaterThan(0);
    await expect(sheet(page), 'the sheet closed').toHaveCount(0, { timeout: 3000 });
  });

  test('a short drag follows the finger, then leaves the sheet open where it was', async ({ page }) => {
    await openToolsSheet(page);
    const { x, y } = await handlePoint(page);
    const before = (await sheet(page).boundingBox())!.y;

    await swipeDown(page, x, y, 40, async () => {
      await expect.poll(async () => (await sheet(page).boundingBox())!.y,
        { message: 'the sheet follows the finger' }).toBeGreaterThan(before + 10);
    });

    await expect(sheet(page)).toBeVisible();
    await expect.poll(async () => (await sheet(page).boundingBox())!.y).toBeCloseTo(before, 0);
  });

  test('tapping outside still closes the sheet', async ({ page }) => {
    await openToolsSheet(page);
    const box = (await sheet(page).boundingBox())!;
    expect(box.y, 'precondition: there is room above the sheet').toBeGreaterThan(20);
    await page.touchscreen.tap(box.x + box.width / 2, box.y / 2);
    await expect(sheet(page)).toHaveCount(0);
  });
});
