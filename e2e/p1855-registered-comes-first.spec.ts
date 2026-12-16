/**
 * P1855: "You're registered" comes first. The journeys jsdom cannot vouch for, against the real auth round-trip and database:
 * signing up from an online event's room (the registration used to be lost), a Clarity Night's order, and the phone sizes.
 * The full matrix of registrations is src/tests/p1855-registered-comes-first.test.tsx.
 */
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, generateTestEmail, setTestSession, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';

test.use({ video: 'off' });
test.setTimeout(120_000);

const MIN = 60_000;

test.describe('P1855: registered comes first', () => {
  let host: TestUser;
  let visitor: TestUser;
  let online: TestEvent;
  let night: TestEvent;
  let hike: TestEvent;
  let oneTapHike: TestEvent;
  let rideHike: TestEvent;
  let mastermind: TestEvent;
  let plain: TestEvent;
  const created: string[] = [];

  const set = async (id: string, fields: Record<string, unknown>) => {
    const { error } = await supabaseAdmin.from('events').update(fields).eq('id', id);
    expect(error).toBeNull();
  };
  const places = async (eventId: string, profileId: string) => {
    const { data, error } = await supabaseAdmin.from('event_rsvps').select('profile_id').eq('event_id', eventId).eq('profile_id', profileId);
    expect(error).toBeNull();
    return data?.length ?? 0;
  };

  test.beforeAll(async () => {
    host = await createTestUser({ name: 'P1855 Host' });
    visitor = await createTestUser({ name: 'P1855 Visitor' });
    const soon = new Date(Date.now() + 20 * MIN); // the room is open (45 minutes before the start)
    const later = new Date(Date.now() + 5 * 24 * 60 * MIN);
    online = await createTestEvent(host.user.id, soon, { title: 'P1855 Online', durationMinutes: 60, location: 'Online' });
    await set(online.id, { meeting_mode: 'online_cp' });
    night = await createTestEvent(host.user.id, later, { title: 'P1855 Night' });
    await set(night.id, { preparation_enabled: true });
    hike = await createTestEvent(host.user.id, later, { title: 'P1855 Hike' });
    await set(hike.id, { flow: 'social-hike', hike_registration: 'when' });
    oneTapHike = await createTestEvent(host.user.id, later, { title: 'P1855 Hike, one tap' });
    await set(oneTapHike.id, { flow: 'social-hike', hike_registration: 'optional' });
    rideHike = await createTestEvent(host.user.id, later, { title: 'P1855 Hike with rides' });
    await set(rideHike.id, { flow: 'social-hike', hike_registration: 'all' });
    mastermind = await createTestEvent(host.user.id, later, { title: 'P1855 Mastermind' });
    await set(mastermind.id, { flow: 'sales-mastermind', canvas_timing: 'at_event' });
    plain = await createTestEvent(host.user.id, later, { title: 'P1855 Plain' });
    await set(plain.id, { preparation_enabled: false });
  });

  test.afterAll(async () => {
    for (const e of [online, night, hike, oneTapHike, rideHike, mastermind, plain]) if (e) await deleteTestEvent(e.id);
    for (const id of created) await deleteTestUser(id).catch(() => {});
    for (const u of [visitor, host]) if (u) await deleteTestUser(u.user.id).catch(() => {});
  });

  const reserve = (page: Page) => page.getByTestId('rsvp-button').filter({ visible: true }).first().click();
  const registered = (page: Page) => page.getByRole('heading', { level: 1, name: "You're registered", exact: true });

  test('smoke: signing up from the room registers the person, says so, and then opens the room', async ({ page, baseURL }) => {
    await page.goto(`/events/${online.slug}/room`);
    await page.getByTestId('room-gate-register').click();
    await reserve(page);
    await expect(page).toHaveURL(/\/signup\?/);
    // The address the app itself built, handed to the sign-up email as signInWithEmail does.
    const asked = new URL(page.url()).searchParams;
    const back = new URLSearchParams({ source: 'signup', redirect: asked.get('redirect')!, action: asked.get('action')! });
    const callback = `${baseURL}/auth/callback?${back}`;
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({
      type: 'signup', email: generateTestEmail(), password: TEST_PASSWORD, options: { redirectTo: callback, data: { name: 'P1855 Joiner' } },
    });
    expect(error).toBeNull();
    const id = data!.user!.id;
    created.push(id);
    await page.goto(`/auth/verify?token_hash=${data!.properties!.hashed_token}&type=email&redirect_to=${encodeURIComponent(callback)}`);
    await expect.poll(() => places(online.id, id), { timeout: 30_000 }).toBe(1);
    await expect(page).toHaveURL(new RegExp(`/events/${online.slug}/confirm`), { timeout: 30_000 });
    // The account came from the admin API, not the sign-up form, so its terms are recorded here. The reload also proves the
    // confirmation stands on the place itself, not on having just arrived.
    const { data: helper } = await supabaseAdmin.from('profiles').select('accepted_terms_version').eq('id', visitor.user.id).single();
    const { error: terms } = await supabaseAdmin.from('profiles').update({ accepted_terms_version: helper!.accepted_terms_version }).eq('id', id);
    expect(terms).toBeNull();
    await page.reload();
    await expect(registered(page)).toBeVisible();
    await page.waitForTimeout(11_000); // it never leaves by itself while the way to the room is shown
    await expect(registered(page)).toBeVisible();
    await uncoveredOnPhones(page);
    await page.getByRole('link', { name: 'Join the room' }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${online.slug}/room`));
  });

  test('a Clarity Night: registered first, the preparation below it, at phone sizes', async ({ page }) => {
    await setTestSession(page, visitor.email);
    await page.goto(`/events/${night.slug}`);
    await reserve(page);
    await expect(page).toHaveURL(new RegExp(`/events/${night.slug}/confirm`), { timeout: 20_000 });
    await expect(registered(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Do your 15-minute preparation' })).toBeAttached();
    await expect(page.getByRole('button', { name: 'Remind me by email' })).toBeVisible();
    await expect(page.getByText(/Clarity Canvas/)).toHaveCount(0);
    await uncoveredOnPhones(page);
  });

  test('a hike answered "now": registered first, the required introduction below it', async ({ page }) => {
    await setTestSession(page, visitor.email);
    await page.goto(`/events/${hike.slug}`);
    await reserve(page);
    await page.getByTestId('hike-when-now').click();
    await page.getByTestId('hike-registration-submit').click();
    await expect(page).toHaveURL(new RegExp(`/events/${hike.slug}/(confirm|prepare)`), { timeout: 20_000 });
    expect(new URL(page.url()).pathname).toBe(`/events/${hike.slug}/confirm`);
    await expect(registered(page)).toBeVisible();
    await expect(page.getByTestId('learn-card-cta')).toBeVisible();
    await expect(page.getByTestId('learn-card-optional')).toHaveText('Required for this hike.');
    await uncoveredOnPhones(page);
  });

  test('a driver: one step at a time, the ride, then the preparation, then the share icons', async ({ page }) => {
    await setTestSession(page, visitor.email);
    await page.goto(`/events/${rideHike.slug}`);
    await reserve(page);
    await page.getByTestId('hike-when-event').click();
    await page.getByTestId('hike-transport-car').click();
    await page.getByTestId('hike-free-seats').fill('2');
    await page.getByTestId('hike-registration-submit').click();
    await expect(page.getByTestId('ride-offer')).toBeVisible({ timeout: 20_000 });
    await expect(registered(page)).toBeVisible();
    await expect(page.getByText(/Please come at/)).toHaveCount(0);
    await expect(page.getByTestId('learn-card-cta')).toHaveCount(0);
    await uncoveredOnPhones(page);
    await page.getByTestId('ride-offer-text').fill('Two seats in my car. Nimman, 13:30');
    await page.getByRole('button', { name: 'Post in event chat' }).click();
    await expect(page.getByTestId('ride-posted')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('learn-card-cta')).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(new RegExp(`/events/${rideHike.slug}/confirm`));
    const { data: chat } = await supabaseAdmin.from('chat_conversations').select('id').eq('event_id', rideHike.id).eq('kind', 'event').single();
    const { data: posts } = await supabaseAdmin.from('chat_messages').select('body').eq('conversation_id', chat!.id);
    expect(posts).toEqual([{ body: 'Two seats in my car. Nimman, 13:30' }]);
    // The link opens the chat, and Back returns to the next step.
    await page.getByTestId('ride-posted').getByRole('button').click();
    await expect(page).toHaveURL(/\/chats\/c\//, { timeout: 20_000 });
    await page.goBack();
    await expect(page.getByTestId('learn-card-cta')).toBeVisible({ timeout: 20_000 });
    // The preparation done: the share icons.
    const at = new Date().toISOString();
    const { error } = await supabaseAdmin.from('event_preparations').upsert({ event_id: rideHike.id, profile_id: visitor.user.id, started_at: at, completed_at: at }, { onConflict: 'event_id,profile_id' });
    expect(error).toBeNull();
    await page.reload();
    await expect(page.getByTestId('registered-share-row')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('learn-card-cta')).toHaveCount(0);
  });

  test('a mastermind answered "now", a one-tap hike and an event without preparation: registered first, at phone sizes', async ({ page }) => {
    await setTestSession(page, visitor.email);
    await page.goto(`/events/${mastermind.slug}`);
    await reserve(page);
    await page.getByTestId('join-improve').click();
    await page.getByTestId('prep-now').click();
    await page.getByLabel('USB-C').click();
    await page.getByTestId('recording-accept').click();
    await page.getByTestId('registration-submit').click();
    for (const e of [mastermind, oneTapHike, plain]) {
      if (e !== mastermind) {
        await page.goto(`/events/${e.slug}`);
        await reserve(page);
      }
      await expect(page).toHaveURL(new RegExp(`/events/${e.slug}/confirm`), { timeout: 20_000 });
      await expect(registered(page)).toBeVisible();
      await uncoveredOnPhones(page);
      await page.setViewportSize({ width: 1280, height: 800 });
    }
  });

  test('opening the confirmation without a place goes to the event', async ({ page }) => {
    // The host has no place, and this kind of confirmation never returned to the event by itself.
    await setTestSession(page, host.email);
    await page.goto(`/events/${night.slug}/confirm`);
    await expect(page).toHaveURL(new RegExp(`/events/${night.slug}$`), { timeout: 20_000 });
  });

  /** Visible without scrolling, and nothing is drawn over it. */
  async function uncoveredOnPhones(page: Page) {
    for (const [width, height] of [[375, 667], [320, 568]] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      const seen = await registered(page).evaluate((h) => {
        const r = h.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return { inView: r.top >= 0 && r.bottom <= window.innerHeight, uncovered: !!top && (h === top || h.contains(top)), noSideScroll: document.documentElement.scrollWidth <= window.innerWidth };
      });
      expect(seen, `${width}x${height}`).toEqual({ inView: true, uncovered: true, noSideScroll: true });
    }
  }
});
