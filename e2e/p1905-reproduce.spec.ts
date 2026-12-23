/**
 * @file p1905-reproduce.spec.ts
 * @description P1905 — on a phone, the Tools sheet closes when swiped down by its handle.
 *
 * The gesture is sent as real touch events through CDP, so the browser produces the same
 * touch and pointer events a finger does. The Tools sheet tests are signed out and read-only;
 * the install sheet test signs in a test user, because only the return-visit prompt opens it.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession } from './helpers/test-user';

test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });

const sheet = (page: Page) => page.getByTestId('event-links-menu');

async function openToolsSheet(page: Page) {
  await page.goto('/stake/understanding');
  await page.getByTestId('event-links-button').filter({ visible: true }).first().tap();
  await expect(sheet(page)).toHaveAttribute('data-shape', 'sheet');
  // The sheet slides in; measure it only once it has stopped moving.
  await waitForSheet(page, sheet(page));
}

/**
 * The drawer library ignores drags for 500ms after a sheet opens. Waiting past that keeps the
 * "stays open" assertions from passing only because the drag was ignored.
 */
async function waitForSheet(page: Page, target: ReturnType<typeof sheet>) {
  await target.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await page.waitForTimeout(600);
}

/**
 * One finger, straight down from (x, y); a negative distance swipes up. `beforeLift` runs while
 * the finger is still down. `steps` and `stepMs` set the speed.
 */
async function swipeDown(
  page: Page, x: number, y: number, distance: number,
  { beforeLift, steps = 12, stepMs = 16 }: { beforeLift?: () => Promise<void>; steps?: number; stepMs?: number } = {},
) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + (distance * i) / steps }],
      });
      if (stepMs) await page.waitForTimeout(stepMs);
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

    await swipeDown(page, x, y, 40, {
      beforeLift: async () => {
        await expect.poll(async () => (await sheet(page).boundingBox())!.y,
          { message: 'the sheet follows the finger' }).toBeGreaterThan(before + 10);
      },
    });

    await expect(sheet(page)).toBeVisible();
    await expect.poll(async () => (await sheet(page).boundingBox())!.y).toBeCloseTo(before, 0);
  });

  test('a short fast flick closes the sheet', async ({ page }) => {
    await openToolsSheet(page);
    const { x, y } = await handlePoint(page);

    // 90px is under a quarter of the sheet's height, so only the speed can close it.
    await swipeDown(page, x, y, 90, { steps: 3, stepMs: 0 });

    await expect(sheet(page)).toHaveCount(0, { timeout: 3000 });
  });

  test('tapping outside still closes the sheet', async ({ page }) => {
    await openToolsSheet(page);
    const box = (await sheet(page).boundingBox())!;
    expect(box.y, 'precondition: there is room above the sheet').toBeGreaterThan(20);
    await page.touchscreen.tap(box.x + box.width / 2, box.y / 2);
    await expect(sheet(page)).toHaveCount(0);
  });

  test.describe('a long list on a short phone', () => {
    test.use({ viewport: { width: 320, height: 568 } });

    test('scrolling the list scrolls it and never closes the sheet; at the top, pulling down closes', async ({ page }) => {
      await openToolsSheet(page);
      await page.getByTestId('event-links-tab-letters').tap();
      const list = sheet(page).locator('nav');
      const scrollTop = () => list.evaluate((el) => el.scrollTop);
      const box = (await list.boundingBox())!;
      const x = box.x + box.width / 2;

      await swipeDown(page, x, box.y + box.height - 20, -(box.height - 60));
      await expect.poll(scrollTop, { message: 'an upward swipe scrolls the list' }).toBeGreaterThan(40);
      await page.waitForTimeout(600);

      const scrolled = await scrollTop();
      await swipeDown(page, x, box.y + 60, 30);
      await expect.poll(scrollTop, { message: 'a downward swipe scrolls back' }).toBeLessThan(scrolled);
      await expect(sheet(page), 'a scrolled list does not drag the sheet').toBeVisible();

      await list.evaluate((el) => { el.scrollTop = 0; });
      await page.waitForTimeout(600);
      await swipeDown(page, x, box.y + 20, box.height - 40);
      await expect(sheet(page), 'at the top of the list, pulling down closes').toHaveCount(0, { timeout: 3000 });
    });
  });

  test.describe('a narrow tablet', () => {
    test.use({ viewport: { width: 800, height: 1000 } });

    test('the Tools sheet closes by its handle below the desktop breakpoint', async ({ page }) => {
      await openToolsSheet(page);
      const { x, y, height } = await handlePoint(page);
      await swipeDown(page, x, y, height * 0.7);
      await expect(sheet(page)).toHaveCount(0, { timeout: 3000 });
    });
  });

  test.describe('the install sheet', () => {
    test.use({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    });
    let userId: string;
    let email: string;

    test.beforeAll(async () => {
      const { user, email: created } = await createTestUser({ name: 'P1905 Install' });
      userId = user.id;
      email = created;
    });
    test.afterAll(async () => { if (userId) await deleteTestUser(userId); });

    test('closes by swiping down', async ({ page }) => {
      // A return visit, which is what shows the install prompt.
      await page.addInitScript(() => {
        localStorage.setItem('pwa_visit_count', '5');
        localStorage.setItem('pwa_last_activity_at', String(Date.now()));
      });
      await setTestSession(page, email);
      await page.goto('/feed');
      await page.getByTestId('install-nudge').getByRole('button', { name: /home screen/i }).tap();
      const install = page.getByRole('dialog').filter({ hasText: 'Add ClarityPledge to your Home Screen' });
      await expect(install).toBeVisible();
      await waitForSheet(page, install);
      const box = (await install.boundingBox())!;

      await swipeDown(page, box.x + box.width / 2, box.y + 20, box.height * 0.7);

      await expect(install).toHaveCount(0, { timeout: 3000 });
    });
  });
});
