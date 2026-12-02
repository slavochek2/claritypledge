/**
 * @file p1757-same-day-duplicate.spec.ts
 * E2E for P1757: same-day event creation, Edit rules, and "Duplicate as new event".
 * Saves screenshots of the host banners at desktop, 375 and 320 to test-results/p1757/.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { supabaseAdmin } from './helpers/supabase-admin';

const SHOTS = 'test-results/p1757';
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

async function shoot(page: Page, name: string) {
  for (const [w, h] of [[1280, 900], [375, 800], [320, 700]] as const) {
    await page.setViewportSize({ width: w, height: h });
    expect(await page.evaluate(() => window.innerWidth)).toBe(w);
    await page.screenshot({ path: `${SHOTS}/${name}-${w}.png`, fullPage: false });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow, `${name} overflows horizontally at ${w}px`).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test.describe('P1757: same-day events and Duplicate', () => {
  let host: TestUser;
  let other: TestUser;

  test.beforeEach(async () => {
    host = await createTestUser({ name: 'P1757 Host' });
    other = await createTestUser({ name: 'P1757 Other' });
  });

  test.afterEach(async () => {
    if (host?.user?.id) {
      const { data } = await supabaseAdmin.from('events').select('id').eq('host_id', host.user.id);
      for (const e of data ?? []) await deleteTestEvent(e.id);
      await deleteTestUser(host.user.id);
    }
    if (other?.user?.id) await deleteTestUser(other.user.id);
  });

  test('host creates an event for later today', async ({ page }) => {
    await setTestSession(page, host.email);
    await page.goto('/events/new');
    // Later TODAY: 20 minutes ahead, and skip within 25 minutes of midnight so it never rolls to tomorrow.
    const start = new Date(Date.now() + 20 * 60_000);
    if (localDate(start) !== localDate(new Date())) test.skip(true, 'too close to midnight for a same-day start');
    await expect(page.locator('#date')).toHaveAttribute('min', localDate(new Date()));
    await page.locator('#title').fill('P1757 same-day walk');
    await page.locator('#date').fill(localDate(start));
    await page.locator('#time').fill(localTime(start));
    await page.locator('#location').fill('Test Park');
    await page.locator('#description').fill('A same-day test walk created by the P1757 e2e.');
    await page.getByRole('button', { name: 'Publish Event' }).click();
    await expect(page).toHaveURL(/\/events\/(?!new)[^/?]+(\?created=true)?$/, { timeout: 15_000 });
    await expect(page.getByText('P1757 same-day walk').first()).toBeVisible();
  });

  test('a start 10 minutes ago is rejected on Create', async ({ page }) => {
    await setTestSession(page, host.email);
    await page.goto('/events/new');
    // 10 min ago, kept on the same local date to exercise the time rule, not the date.
    const now = new Date();
    if (now.getHours() === 0 && now.getMinutes() < 10) test.skip(true, 'too close to midnight');
    const past = new Date(now.getTime() - 10 * 60_000);
    await page.locator('#title').fill('P1757 past start');
    await page.locator('#date').fill(localDate(past));
    await page.locator('#time').fill(localTime(past));
    await page.locator('#location').fill('Test Park');
    await page.locator('#description').fill('Every other field is valid so only the time rule can reject.');
    await page.getByRole('button', { name: 'Publish Event' }).click();
    await expect(page.getByText('Event must be now or in the future')).toBeVisible();
  });

  test('upcoming hosted event: banner has Edit, Cancel, Duplicate; Duplicate prefills', async ({ page }) => {
    const srcStart = new Date(Date.now() + 3 * 24 * 3600_000);
    const ev: TestEvent = await createTestEvent(host.user.id, srcStart, {
      title: 'P1757 source event',
    });
    // The source has an attendee, so "the duplicate has zero" can actually fail.
    const { error: rsvpErr } = await supabaseAdmin.from('event_rsvps').insert({ event_id: ev.id, profile_id: other.user.id });
    expect(rsvpErr).toBeNull();
    await setTestSession(page, host.email);
    await page.goto(`/events/${ev.slug}`);
    await expect(page.getByText("You're hosting this event")).toBeVisible();
    await expect(page.getByRole('button', { name: /^edit/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /cancel event/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /^duplicate$/i })).toBeVisible();
    await shoot(page, 'upcoming-banner');

    await page.getByRole('button', { name: /^duplicate$/i }).click();
    await expect(page).toHaveURL(new RegExp(`/events/new\\?from=${ev.slug}`));
    await expect(page.locator('#title')).toHaveValue('P1757 source event');
    await expect(page.locator('#date')).toHaveValue('');
    await shoot(page, 'duplicate-form');

    // Submitting the duplicate makes a NEW event with zero attendees; the source is unchanged.
    const when = new Date(Date.now() + 5 * 24 * 3600_000);
    await page.locator('#date').fill(localDate(when));
    await page.getByRole('button', { name: 'Publish Event' }).click();
    await expect(page).toHaveURL(/\/events\/(?!new)[^/?]+(\?created=true)?$/, { timeout: 15_000 });
    const newSlug = new URL(page.url()).pathname.split('/').pop();
    expect(newSlug).not.toBe(ev.slug);
    const { data: created } = await supabaseAdmin.from('events').select('id').eq('slug', newSlug!).single();
    const { count } = await supabaseAdmin.from('event_rsvps').select('*', { count: 'exact', head: true }).eq('event_id', created!.id);
    expect(count).toBe(0);
    const { data: src } = await supabaseAdmin.from('events').select('title, datetime').eq('slug', ev.slug).single();
    expect(src!.title).toBe('P1757 source event');
    expect(new Date(src!.datetime).getTime()).toBe(srcStart.getTime());
  });

  test('ended hosted event: banner shows Duplicate only; edit URL refuses', async ({ page }) => {
    const ev = await createTestEvent(host.user.id, new Date(Date.now() - 2 * 24 * 3600_000), {
      title: 'P1757 ended event',
    });
    await setTestSession(page, host.email);
    await page.goto(`/events/${ev.slug}`);
    await expect(page.getByText('You hosted this event')).toBeVisible();
    await expect(page.getByRole('button', { name: /^duplicate$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /cancel event/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^edit/i })).toHaveCount(0);
    await shoot(page, 'ended-banner');

    await page.goto(`/events/${ev.slug}/edit`);
    await expect(page.getByText("This event has ended and can't be edited.")).toBeVisible();
    await page.getByRole('link', { name: 'Duplicate as new event' }).click();
    await expect(page.locator('#title')).toHaveValue('P1757 ended event');
  });

  test('non-host sees no Duplicate, and ?from= of someone else is ignored', async ({ page }) => {
    const ev = await createTestEvent(host.user.id, new Date(Date.now() + 3 * 24 * 3600_000), {
      title: 'P1757 not yours',
    });
    await setTestSession(page, other.email);
    await page.goto(`/events/${ev.slug}`);
    await expect(page.getByText('P1757 not yours').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^duplicate$/i })).toHaveCount(0);
    // Wait for the source-event fetch itself, so an empty title is the result, not the start state.
    const fetched = page.waitForResponse((res) => res.url().includes('/rest/v1/events') && res.url().includes(ev.slug));
    await page.goto(`/events/new?from=${ev.slug}`);
    await fetched;
    await page.waitForTimeout(500);
    await expect(page.locator('#title')).toHaveValue('');
  });
});
