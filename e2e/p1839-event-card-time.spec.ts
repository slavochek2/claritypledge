/**
 * @file p1839-event-card-time.spec.ts
 * P1839: a visitor in Berlin reads /events. An in-person event in Bangkok shows its own time; an online one shows the
 * visitor's time and the host's. The card and the event's page agree. Set P1839_SHOTS to a folder for pictures.
 */
import { test, expect } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { supabaseAdmin } from './helpers/supabase-admin';

test.use({ timezoneId: 'Europe/Berlin' });

const SIZES = [
  { name: 'phone', width: 375, height: 800 },
  { name: 'narrow', width: 320, height: 700 },
  { name: 'desktop', width: 1280, height: 900 },
];

test.describe('P1839: event cards show the right time', () => {
  let host: TestUser;
  const made: TestEvent[] = [];
  let walk: TestEvent;
  let call: TestEvent;

  test.beforeAll(async () => {
    host = await createTestUser({ name: 'P1839 Host' });
    const start = new Date(Date.now() + 5 * 86_400_000);
    start.setUTCHours(2, 0, 0, 0); // 09:00 in Bangkok; 03:00 or 04:00 in Berlin, by season
    walk = await createTestEvent(host.user.id, start, { title: 'P1839 walk', timezone: 'Asia/Bangkok', location: 'Some Park' });
    made.push(walk);
    call = await createTestEvent(host.user.id, start, { title: 'P1839 call', timezone: 'Asia/Bangkok', location: '' });
    made.push(call);
    const { error } = await supabaseAdmin.from('events').update({ meeting_mode: 'online_cp' }).eq('id', call.id);
    expect(error).toBeNull();
  });
  test.afterAll(async () => {
    for (const e of made) await deleteTestEvent(e.id);
    if (host?.user?.id) await deleteTestUser(host.user.id);
  });

  for (const size of SIZES) {
    test(`${size.name}: in person at 09:00, online at the visitor's time and the host's`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe('Europe/Berlin'); // control
      await setTestSession(page, host.email);
      await page.goto('/events');
      const card = (e: TestEvent) => page.locator(`[data-testid="event-card"][href$="/${e.slug}"]`).first();
      const time = (e: TestEvent) => card(e).getByTestId('event-card-time');
      await expect(time(walk)).toHaveText(/ at 09:00 \(UTC\+7 Bangkok\)$/, { timeout: 30_000 });
      await expect(time(call)).toHaveText(/ at 0[34]:00 your time \(09:00 Bangkok, host time\)$/);

      for (const [name, e] of [['walk', walk], ['call', call]] as const) {
        await card(e).scrollIntoViewIfNeeded();
        const over = await card(e).evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node.querySelector('[data-testid="event-card-time"]')!);
          return Math.max(...[...range.getClientRects()].map((r) => r.right)) - node.getBoundingClientRect().right;
        });
        expect(over, `${name}: the time runs past the card`).toBeLessThan(0);
        if (process.env.P1839_SHOTS) await card(e).screenshot({ path: `${process.env.P1839_SHOTS}/${size.name}-${name}.png` });
      }

      await page.goto(`/events/${walk.slug}`);
      await expect(page.getByText('9:00 AM', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
      await page.goto(`/events/${call.slug}`);
      await expect(page.getByText('(9:00 AM Bangkok, host time)', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    });
  }
});
