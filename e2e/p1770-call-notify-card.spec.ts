/**
 * @file p1770-call-notify-card.spec.ts
 * @description P1770: the call-notification card in the real app, at three widths. The end of a call is noted through the
 * card's own module (no engine); what brings it in a call is covered by src/tests/p1770-call-notify-card.test.tsx.
 */
// One worker: one test user for all three widths (see the spec's Cost Budget).
import { test, expect } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

test.describe.configure({ mode: 'serial' });
const OFFER = 'call-notify-offer';
let user: TestUser;
test.beforeAll(async () => { user = await createTestUser(); });
test.afterAll(async () => { if (user) await deleteTestUser(user.user.id); });

for (const [w, hgt] of [[320, 700], [375, 812], [1280, 800]] as const) {
  test(`the card fits at ${w} px, leaves the page usable, and Not now closes it for good`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: hgt });
    // Headless Chromium starts as refused; the card is for a browser still to be asked.
    await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'default' }));
    await setTestSession(page, user.email);
    await page.goto('/chats');
    await expect(page.getByTestId('chat-list')).toBeVisible();
    await expect(page.getByTestId(OFFER)).toHaveCount(0);
    const path = '/src/app/pages/chat/call/call-notify-card-state.ts';
    const end = () => page.evaluate(async ([p, id]) => {
      const m = await import(/* @vite-ignore */ p);
      m.noteCallEnded(id);
    }, [path, user.user.id]);
    await end();
    const card = page.getByTestId(OFFER);
    await expect(card).toBeVisible();
    await page.screenshot({ path: `test-results/p1770-${w}.png` });
    const box = (await card.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    if (w >= 640) expect(box.width).toBe(320);
    expect(box.x + box.width).toBeLessThanOrEqual(w);
    const nav = page.locator('[data-nav="bottom"]');
    if (await nav.isVisible()) expect(box.y + box.height).toBeLessThan((await nav.boundingBox())!.y);
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth && !el.contains(document.activeElement))).toBe(true);
    await card.getByRole('button', { name: 'Not now' }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('chat-list')).toBeVisible();
    await end();
    await expect(page.getByTestId(OFFER)).toHaveCount(0);
  });
}
