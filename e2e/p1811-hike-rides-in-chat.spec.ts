/**
 * P1811: on a hike whose form asks transport (automatic, there is no switch), registering posts nothing; the confirm page and event
 * page offer the post the person's own answers call for (an empty box, never prefilled); posting stores it once and opens the
 * event chat; a rider who registers later finds it from the event page; and other attendees still cannot read anyone's answers.
 * One test covers a hike whose form does not ask transport: no offer, and the server refuses.
 */
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { supabaseAdmin } from './helpers/supabase-admin';

const POST = "I'm driving and have 2 free seats. Nimman, 7:00";

const messages = async (eventId: string) => {
  const { data: chat, error: chatError } = await supabaseAdmin.from('chat_conversations').select('id').eq('event_id', eventId).eq('kind', 'event').maybeSingle();
  if (chatError) throw chatError;
  if (!chat) return [];
  const { data, error } = await supabaseAdmin.from('chat_messages').select('body, author_id').eq('conversation_id', chat.id);
  if (error) throw error;
  return data;
};

async function register(page: Page, event: TestEvent, transport: 'car' | 'need_ride' | 'bike_or_foot', seats?: number) {
  await page.goto(`/events/${event.slug}`);
  await page.getByTestId('rsvp-button').filter({ visible: true }).click({ timeout: 20_000 });
  await page.getByTestId('hike-when-event').click();
  await page.getByTestId(`hike-transport-${transport}`).click();
  if (seats !== undefined) await page.getByTestId('hike-free-seats').fill(String(seats));
  const said = await page.getByTestId('hike-registration-questions').innerText();
  await page.getByTestId('hike-registration-submit').click();
  await expect(page).toHaveURL(new RegExp(`/events/${event.slug}/confirm`), { timeout: 20_000 });
  return said;
}

/** A direct client with this page's own session: what the person could do outside the app's screens. */
async function clientOf(page: Page) {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => /auth-token$/.test(k));
    return key ? (JSON.parse(localStorage.getItem(key) ?? '{}').access_token as string) : null;
  });
  expect(token).toBeTruthy();
  return createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false },
  });
}

test.describe.serial('P1811 — hike rides in the event chat', () => {
  let host: TestUser, driver: TestUser, rider: TestUser, walker: TestUser;
  let event: TestEvent, plain: TestEvent, rules: TestEvent;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    [host, driver, rider, walker] = [
      await createTestUser({ name: 'P1811 Host' }), await createTestUser({ name: 'P1811 Driver' }),
      await createTestUser({ name: 'P1811 Rider' }), await createTestUser({ name: 'P1811 Walker' }),
    ];
    const start = new Date(Date.now() + 6 * 24 * 3600 * 1000);
    const make = async (title: string, hikeRegistration: string) => {
      const e = await createTestEvent(host.user.id, start, { title, isHidden: true, location: 'Test cafe, Chiang Mai' });
      const { error } = await supabaseAdmin.from('events').update({ flow: 'social-hike', hike_registration: hikeRegistration }).eq('id', e.id);
      expect(error).toBeNull();
      const { error: chatError } = await supabaseAdmin.from('event_private_info').insert({ event_id: e.id, group_chat_url: 'https://chat.whatsapp.com/p1811test' });
      expect(chatError).toBeNull();
      return e;
    };
    event = await make('P1811 Ride hike', 'all');
    plain = await make('P1811 Plain hike', 'when');
    rules = await make('P1811 Rules hike', 'all');
  });

  test.afterAll(async () => {
    for (const e of [event, plain, rules]) if (e) await deleteTestEvent(e.id);
    for (const u of [host, driver, rider, walker]) if (u) await deleteTestUser(u.user.id);
  });

  test('a driver registers (nothing is posted), posts once from the event page, and lands in the chat', async ({ page }) => {
    test.setTimeout(120_000);
    await setTestSession(page, driver.email);
    const said = await register(page, event, 'car', 2);
    expect(said).toContain('you can post your free seats in the event chat');
    expect(await messages(event.id)).toHaveLength(0);
    // The confirm page shows the same offer, and the preparation waits for it (P1855).
    await expect(page.getByTestId('ride-offer')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('learn-card-cta')).toHaveCount(0);

    await page.goto(`/events/${event.slug}`);
    await expect(page.getByTestId('open-event-chat')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ride-offer-text')).toHaveValue("I'm driving and have 2 free seats. ");
    await page.getByTestId('ride-offer-text').fill(POST);
    await page.getByTestId('ride-offer-post').dblclick();
    await expect(page).toHaveURL(/\/chats\/c\//, { timeout: 20_000 });
    await expect(page.getByText(POST).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
    expect(await messages(event.id)).toEqual([{ body: POST, author_id: driver.user.id }]);

    await page.goto(`/events/${event.slug}`);
    await expect(page.getByTestId('open-event-chat')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('ride-offer')).toHaveCount(0);
  });

  test('a rider who registers later finds the post from the event page, and "Not now" is for good', async ({ page }) => {
    test.setTimeout(120_000);
    await setTestSession(page, rider.email);
    await register(page, event, 'need_ride');
    // The preparation page has its own task and shows no offer, although this person still has one.
    await page.goto(`/events/${event.slug}/prepare`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('ride-offer')).toHaveCount(0);
    await page.goto(`/events/${event.slug}`);
    await expect(page.getByTestId('ride-offer-text')).toHaveValue('I need a ride. ', { timeout: 20_000 });
    await page.getByTestId('ride-offer-not-now').click();
    await expect(page.getByTestId('ride-offer')).toHaveCount(0);
    await page.getByTestId('open-event-chat').click();
    await expect(page).toHaveURL(/\/chats\/c\//, { timeout: 20_000 });
    await expect(page.getByText(POST).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
    await page.goto(`/events/${event.slug}`);
    await expect(page.getByTestId('open-event-chat')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('ride-offer')).toHaveCount(0);
    // Answered on the event page: settled on the confirm page too.
    await page.goto(`/events/${event.slug}/confirm`);
    await expect(page.getByTestId('learn-card-cta')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ride-offer')).toHaveCount(0);
    expect(await messages(event.id)).toHaveLength(1);
  });

  test("a walker gets no offer, cannot read others' answers and cannot post a ride for themselves or sign for others", async ({ page }) => {
    test.setTimeout(120_000);
    await setTestSession(page, walker.email);
    await register(page, event, 'bike_or_foot');
    await page.goto(`/events/${event.slug}`);
    await expect(page.getByTestId('open-event-chat')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('ride-offer')).toHaveCount(0);

    const asWalker = await clientOf(page);
    const { data: rows, error } = await asWalker.from('event_hike_answers').select('profile_id').eq('event_id', event.id);
    expect(error).toBeNull();
    expect(rows).toEqual([{ profile_id: walker.user.id }]);
    const refused = await asWalker.rpc('post_ride_offer', { p_event: event.id, p_body: 'x' });
    expect(refused.error?.code).toBe('22023');
    const forged = await asWalker.from('event_hike_answers').update({ ride_offer: 'posted' }).eq('event_id', event.id).select();
    expect(forged.error ?? (forged.data?.length === 0 ? 'no rows' : null)).toBeTruthy();
    expect(await messages(event.id)).toHaveLength(1);
  });

  test('a hike whose form does not ask transport: no offer, and the server refuses', async ({ page }) => {
    test.setTimeout(120_000);
    await setTestSession(page, driver.email);
    await page.goto(`/events/${plain.slug}`);
    await page.getByTestId('rsvp-button').filter({ visible: true }).click({ timeout: 20_000 });
    await expect(page.getByTestId('hike-transport-car')).toHaveCount(0);
    await page.getByTestId('hike-when-event').click();
    await page.getByTestId('hike-registration-submit').click();
    await expect(page).toHaveURL(new RegExp(`/events/${plain.slug}/confirm`), { timeout: 20_000 });
    await page.goto(`/events/${plain.slug}`);
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('ride-offer')).toHaveCount(0);
    const refused = await (await clientOf(page)).rpc('post_ride_offer', { p_event: plain.id, p_body: 'x' });
    expect(refused.error?.code).toBe('22023');
    expect(await messages(plain.id)).toHaveLength(0);
  });

  test('the server itself: no post before the press, one post however often it is called, none after the start or a cancel', async ({ page }) => {
    test.setTimeout(120_000);
    await setTestSession(page, driver.email);
    await register(page, rules, 'car', 1);
    const me = await clientOf(page);
    const post = (body: string) => me.rpc('post_ride_offer', { p_event: rules.id, p_body: body });
    const set = async (over: object) => { const { error } = await supabaseAdmin.from('events').update(over).eq('id', rules.id); expect(error).toBeNull(); };
    const start = new Date(Date.now() + 6 * 24 * 3600 * 1000).toISOString();

    await set({ datetime: new Date(Date.now() - 60_000).toISOString() });
    expect((await post('after the start')).error?.code).toBe('22023');
    await set({ datetime: start, status: 'cancelled' });
    expect((await post('cancelled')).error?.code).toBe('22023');
    await set({ status: 'upcoming' });
    expect(await messages(rules.id)).toHaveLength(0);

    const both = await Promise.all([post('first'), post('second')]);
    expect(both.map((r) => r.error)).toEqual([null, null]);
    expect(both[0].data).toBe(both[1].data);
    expect(await messages(rules.id)).toHaveLength(1);
    // A retry after a lost reply still gets the chat, even once the hike has started.
    await set({ datetime: new Date(Date.now() - 60_000).toISOString() });
    const again = await post('third');
    expect(again.data).toBe(both[0].data);
    expect(await messages(rules.id)).toHaveLength(1);
  });

  test('no answer a person can give at registration posts anything', async ({ page }) => {
    test.setTimeout(120_000);
    await setTestSession(page, walker.email);
    await page.goto(`/events/${event.slug}`);
    const me = await clientOf(page);
    const before = await messages(event.id);
    const ways: [string, number | null][] = [['car', 0], ['car', 2], ['motorbike', 0], ['motorbike', 1], ['need_ride', null], ['bike_or_foot', null]];
    for (const [transport, seats] of ways) {
      for (const help of [null, 'lead', 'sweep', 'welcomer', 'other', ...(transport === 'need_ride' ? ['transport_lead'] : [])]) {
        const left = await me.from('event_rsvps').delete().eq('event_id', event.id).eq('profile_id', walker.user.id);
        expect(left.error).toBeNull();
        const { data, error } = await me.rpc('register_for_hike', {
          p_slug: event.slug, p_when: 'event', p_transport: transport, p_free_seats: seats, p_help: help, p_help_other: help === 'other' ? 'Snacks' : null,
        });
        expect(error, `${transport} ${seats} ${help}`).toBeNull();
        expect(data, `${transport} ${seats} ${help}`).toBe('ok');
      }
    }
    expect(await messages(event.id)).toEqual(before);
  });

  test('the host opens the event chat from the event page too', async ({ page }) => {
    test.setTimeout(120_000);
    await setTestSession(page, host.email);
    await page.goto(`/events/${event.slug}`);
    await page.getByTestId('open-event-chat').click({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/chats\/c\//, { timeout: 20_000 });
    await expect(page.getByText(POST).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
  });
});
