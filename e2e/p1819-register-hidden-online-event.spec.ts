/**
 * P1819 (founder report 2026-12-09): on TEST, "Register" on the 15 December event did nothing for a signed-in visitor.
 * The event is hidden, online (online_cp), limited to 20 and plain (no series, no flow). This spec builds an event with
 * exactly those settings and drives the signed-in registration end to end: the seat is made and the person lands on the
 * confirmation. The generic hidden-event registration (e2e/p1603-hidden-events.spec.ts) passed while this failed.
 */
import { test, expect } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { supabaseAdmin } from './helpers/supabase-admin';

test.describe('P1819 — registering for a hidden, online, limited plain event', () => {
  let host: TestUser;
  let visitor: TestUser;
  let event: TestEvent;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    host = await createTestUser({ name: 'P1819 Host' });
    visitor = await createTestUser({ name: 'P1819 Visitor' });
    event = await createTestEvent(host.user.id, new Date(Date.now() + 6 * 24 * 3600 * 1000), {
      title: 'P1819 Stuck Meetings Test', isHidden: true, durationMinutes: 60, timezone: 'Europe/Paris',
      location: "Online: the video call in this event's chat",
    });
    const { error } = await supabaseAdmin.from('events')
      .update({ meeting_mode: 'online_cp', max_attendees: 20 }).eq('id', event.id);
    expect(error).toBeNull();
  });

  test.afterAll(async () => {
    if (event) await deleteTestEvent(event.id);
    if (host) await deleteTestUser(host.user.id);
    if (visitor) await deleteTestUser(visitor.user.id);
  });

  test('a signed-in visitor reserves a seat and lands on the confirmation', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await setTestSession(page, visitor.email);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/events/${event.slug}`);
    await expect(page.getByRole('heading', { name: event.title })).toBeVisible({ timeout: 15000 });
    await page.getByTestId('rsvp-button').filter({ visible: true }).click();
    await expect(page, `console errors: ${errors.join(' | ')}`).toHaveURL(new RegExp(`/events/${event.slug}/confirm`), { timeout: 20000 });
    const { data } = await supabaseAdmin.from('event_rsvps').select('profile_id').eq('event_id', event.id).eq('profile_id', visitor.user.id);
    expect(data ?? []).toHaveLength(1);
  });

  // Root cause of the report: the session is known before the profile is read (AuthContext), and the page treated
  // "session but no profile yet" as signed out. On TEST the profile read takes seconds, so the founder's click sent a
  // signed-in person to /signup, which bounced them back: nothing seemed to happen. The read is delayed here to open
  // that window on purpose.
  const slowProfile = async (page: import('@playwright/test').Page) => {
    await page.route('**/rest/v1/rpc/get_profile_by_id*', async (route) => {
      await new Promise((r) => setTimeout(r, 6000));
      await route.continue();
    });
  };

  test('while the profile is still loading, a signed-in visitor is never sent to sign up, and registers once it loads', async ({ page }) => {
    await supabaseAdmin.from('event_rsvps').delete().eq('event_id', event.id).eq('profile_id', visitor.user.id);
    await setTestSession(page, visitor.email);
    await slowProfile(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/events/${event.slug}`);
    await expect(page.getByRole('heading', { name: event.title })).toBeVisible({ timeout: 15000 });
    // Inside the window: whatever is shown must not be a button that leads to sign-up.
    const early = page.getByTestId('rsvp-button').filter({ visible: true });
    if (await early.count()) {
      await early.click({ timeout: 1000 }).catch(() => {});
      await page.waitForTimeout(1500);
      expect(page.url()).not.toMatch(/\/signup/);
    }
    // Once the profile is in, the same button registers.
    await page.getByTestId('rsvp-button').filter({ visible: true }).click({ timeout: 20000 });
    await expect(page).toHaveURL(new RegExp(`/events/${event.slug}/confirm`), { timeout: 20000 });
  });

  test('while the profile is still loading, the host is never offered a seat on their own event', async ({ page }) => {
    await setTestSession(page, host.email);
    await slowProfile(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/events/${event.slug}`);
    await expect(page.getByRole('heading', { name: event.title })).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('rsvp-button').filter({ visible: true })).toHaveCount(0);
    await expect(page.getByText("You're hosting this event")).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('rsvp-button').filter({ visible: true })).toHaveCount(0);
  });
});
