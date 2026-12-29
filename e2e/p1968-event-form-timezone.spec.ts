/**
 * @file p1968-event-form-timezone.spec.ts
 * P1968: with the browser in Bangkok, a host creates an event for 15:00 in Paris. It is stored, shown and offered for
 * editing as 15:00 in Paris. Runs at phone, narrow and desktop size; set P1968_SHOTS to a folder to keep screenshots.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { deleteTestEvent } from './helpers/test-event';
import { supabaseAdmin } from './helpers/supabase-admin';

test.use({ timezoneId: 'Asia/Bangkok' });

const SIZES = [
  { name: 'phone', width: 375, height: 800 },
  { name: 'narrow', width: 320, height: 700 },
  { name: 'desktop', width: 1280, height: 900 },
];
// A winter date two years ahead, so Paris is one hour ahead of UTC and the event is always in the future.
const DAY = `${new Date().getUTCFullYear() + 2}-01-14`;

test.describe('P1968: an event keeps the time of its own timezone', () => {
  let host: TestUser;
  test.beforeEach(async () => { host = await createTestUser({ name: 'P1968 Host' }); });
  test.afterEach(async () => {
    if (!host?.user?.id) return;
    const { data } = await supabaseAdmin.from('events').select('id').eq('host_id', host.user.id);
    for (const e of data ?? []) await deleteTestEvent(e.id);
    await deleteTestUser(host.user.id);
  });

  const start = async () => (await supabaseAdmin.from('events').select('slug, datetime, timezone').eq('host_id', host.user.id).single()).data!;
  const shoot = async (page: Page, name: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), `${name} overflows`).toBe(false);
    await page.locator('#timezone').scrollIntoViewIfNeeded();
    if (process.env.P1968_SHOTS) await page.screenshot({ path: `${process.env.P1968_SHOTS}/${name}.png` });
  };

  for (const size of SIZES) {
    test(`${size.name}: 15:00 in Paris, entered in Bangkok, stays 15:00 in Paris`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await setTestSession(page, host.email);
      await page.goto('/events/new');
      expect(await page.evaluate(() => new Date('2030-01-01T00:00:00Z').getHours())).toBe(7); // control: Bangkok
      await page.locator('#title').fill('P1968 Paris walk');
      await page.locator('#timezone').selectOption('Europe/Paris');
      await page.locator('#date').fill(DAY);
      await page.locator('#time').fill('15:00');
      await page.locator('#location').fill('Test Park');
      await page.locator('#description').fill('Entered in Bangkok for Paris by the P1968 e2e.');
      await shoot(page, `${size.name}-create`);
      await page.getByRole('button', { name: 'Publish Event' }).click();
      await expect(page).toHaveURL(/\/events\/(?!new)[^/?]+(\?created=true)?$/, { timeout: 30_000 });
      const saved = await start();
      expect(new Date(saved.datetime).toISOString()).toBe(`${DAY}T14:00:00.000Z`);
      expect(saved.timezone).toBe('Europe/Paris');
      await expect(page.getByText(/\b(3:00\s?PM|15:00)\b/i).first()).toBeVisible();

      // An unlisted timezone is shown as itself, not as the list's first entry.
      await supabaseAdmin.from('events').update({ timezone: 'Europe/Berlin' }).eq('host_id', host.user.id);
      await page.goto(`/events/${saved.slug}/edit`);
      await expect(page.locator('#time')).toHaveValue('15:00', { timeout: 30_000 });
      await expect(page.locator('#date')).toHaveValue(DAY);
      await expect(page.locator('#timezone')).toHaveValue('Europe/Berlin');
      await shoot(page, `${size.name}-edit`);

      // Saved again with a new time only.
      await page.locator('#time').fill('16:30');
      await page.getByRole('button', { name: /save/i }).click();
      await expect.poll(async () => new Date((await start()).datetime).toISOString(), { timeout: 30_000 }).toBe(`${DAY}T15:30:00.000Z`);
    });
  }
});
