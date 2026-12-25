/**
 * @file p1927-waiting-list.spec.ts
 * @description P1927 in the browser: a full event with a limit offers "Join the waiting list" instead of a dead end.
 * Covers the roundtable shape (no flow set, meeting questions, a limit), a one-tap event with a limit, an event without a
 * limit (unchanged), the person's view once listed (Change my answers, Leave), the host's view (the answers under each
 * name), and the first in line getting a freed place. Phone widths (375, 320) and desktop for each state.
 *
 * Set P1927_SHOTS=<folder> to also save screenshots for a person to look at.
 * Run: npx playwright test --project=chromium e2e/p1927-waiting-list.spec.ts --workers=1
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { supabaseAdmin } from './helpers/supabase-admin';
import { WAITLIST_BUTTON, WAITLIST_CHANGE_ANSWERS, WAITLIST_JOINED, WAITLIST_SAVE_ANSWERS } from '../src/app/prototypes/events/components/registration-copy';

const SHOTS = process.env.P1927_SHOTS;
const WIDTHS: Array<[string, number, number]> = [['375', 375, 667], ['320', 320, 640], ['1280', 1280, 900]];
const DAY = 24 * 3600 * 1000;

test.describe('P1927: a waiting list on every event with a limit', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });
  let host: TestUser, a: TestUser, b: TestUser, visitor: TestUser, tapper: TestUser;
  let roundtable: TestEvent, oneTap: TestEvent, open: TestEvent;
  const users: TestUser[] = [];
  const events: TestEvent[] = [];

  const register = async (ev: TestEvent, u: TestUser, meeting: boolean) => {
    if (meeting) {
      const { error } = await supabaseAdmin.from('event_meeting_answers').insert({
        event_id: ev.id, profile_id: u.user.id, linkedin_url: `https://www.linkedin.com/in/p1927-${u.user.id.slice(0, 8)}`,
        hosting_frequency: 'hs_monthly', meeting_kinds: ['kickoff'], own_meetings: [],
      });
      expect(error).toBeNull();
    }
    expect((await supabaseAdmin.from('event_rsvps').insert({ event_id: ev.id, profile_id: u.user.id })).error).toBeNull();
  };

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    for (const n of ['Hosta', 'Ana', 'Ben', 'Vera', 'Tom']) users.push(await createTestUser({ name: `${n} Pwui` }));
    [host, a, b, visitor, tapper] = users as [TestUser, TestUser, TestUser, TestUser, TestUser];
    const at = new Date(Date.now() + 9 * DAY);
    // The roundtable's shape: no flow set (Clarity Night), meeting questions, a limit. Full: 2 of 2.
    roundtable = await createTestEvent(host.user.id, at, { title: 'P1927 Roundtable', durationMinutes: 90, location: 'Somewhere in town' });
    oneTap = await createTestEvent(host.user.id, at, { title: 'P1927 One Tap Night', durationMinutes: 90, location: 'Somewhere in town' });
    open = await createTestEvent(host.user.id, at, { title: 'P1927 Open Night', durationMinutes: 90, location: 'Somewhere in town' });
    events.push(roundtable, oneTap, open);
    expect((await supabaseAdmin.from('events').update({ asks_meeting_questions: true, max_attendees: 2 }).eq('id', roundtable.id)).error).toBeNull();
    expect((await supabaseAdmin.from('events').update({ max_attendees: 1 }).eq('id', oneTap.id)).error).toBeNull();
    await register(roundtable, a, true);
    await register(roundtable, b, true);
    await register(oneTap, a, false);
  });

  test.afterAll(async () => {
    test.setTimeout(120_000);
    const ids = events.map((e) => e.id);
    const gone = async () => {
      await supabaseAdmin.from('email_send_log').delete().in('event_id', ids);
      for (const id of ids) await deleteTestEvent(id);
      const { data, error } = await supabaseAdmin.from('events').select('id').in('id', ids);
      return error ? error.message : data.length;
    };
    try {
      await expect.poll(gone, { timeout: 20_000 }).toBe(0);
    } finally {
      for (const u of users) await deleteTestUser(u.user.id);
    }
  });

  const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };
  const button = (page: Page) => page.getByTestId('rsvp-button').filter({ visible: true }).first();
  const go = async (page: Page, ev: TestEvent, width = 375, height = 667) => {
    await page.setViewportSize({ width, height });
    await page.goto(`/events/${ev.slug}`);
    await expect(page.getByRole('heading', { name: ev.title })).toBeVisible({ timeout: 20_000 });
  };
  /** Each width, scrolled to the element, saved as <name>-<width>; no sideways scrolling at any width. */
  const atWidths = async (page: Page, name: string, target: () => ReturnType<Page['getByTestId']>) => {
    for (const [w, width, height] of WIDTHS) {
      await page.setViewportSize({ width, height });
      await target().scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await shot(page, `${name}-${w}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} at ${w}: nothing wider than the page`).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize({ width: 375, height: 667 });
  };

  test('smoke: signed out, the full roundtable offers the waiting list, with no page errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.context().clearCookies();
    await page.addInitScript(() => localStorage.clear());
    await go(page, roundtable);
    await expect(button(page)).toHaveText(WAITLIST_BUTTON);
    await expect(button(page)).toBeEnabled();
    await atWidths(page, 'signed-out-full', () => button(page));
    expect(errors).toEqual([]);
  });

  test('signed in: the roundtable form opens as the waiting list, and joining keeps the answers', async ({ page }) => {
    await setTestSession(page, visitor.email);
    await go(page, roundtable);
    await expect(button(page)).toHaveText(WAITLIST_BUTTON);
    await button(page).click();
    const form = page.getByTestId('meeting-registration-questions');
    await expect(form).toBeVisible({ timeout: 15_000 });
    await expect(form.getByRole('heading', { name: WAITLIST_BUTTON })).toBeVisible();
    await page.waitForTimeout(400); // the dialog's opening animation
    await form.getByLabel('Weekly', { exact: true }).click();
    await form.getByLabel('Hiring', { exact: true }).click();
    await page.getByTestId('meeting-linkedin').fill('linkedin.com/in/p1927-vera');
    await atWidths(page, 'waitlist-form', () => page.getByTestId('meeting-registration-submit'));
    await page.getByTestId('meeting-registration-submit').click();

    const joined = page.getByTestId('waitlist-joined').filter({ visible: true }).first();
    await expect(joined).toContainText(WAITLIST_JOINED, { timeout: 15_000 });
    await expect(page.getByTestId('waitlist-change-answers').filter({ visible: true }).first()).toHaveText(WAITLIST_CHANGE_ANSWERS);
    await expect(page.getByTestId('waitlist-leave').filter({ visible: true }).first()).toBeVisible();
    await atWidths(page, 'joined', () => joined);

    const { data: entry } = await supabaseAdmin.from('event_waitlist').select('answers').eq('event_id', roundtable.id).eq('profile_id', visitor.user.id).single();
    expect(entry?.answers).toMatchObject({ frequency: 'hs_weekly', kinds: ['hiring'] });
    const { data: seat } = await supabaseAdmin.from('event_rsvps').select('id').eq('event_id', roundtable.id).eq('profile_id', visitor.user.id);
    expect(seat, 'joining the list is not a place').toEqual([]);

    // Change my answers: the same form, filled with what was given.
    await page.getByTestId('waitlist-change-answers').filter({ visible: true }).first().click();
    await expect(form).toBeVisible();
    await expect(form.getByLabel('Weekly', { exact: true })).toBeChecked();
    await expect(form.getByLabel('Hiring', { exact: true })).toBeChecked();
    // Already listed: the form says it changes the answers, not that it joins.
    await expect(form.getByRole('heading', { name: WAITLIST_CHANGE_ANSWERS })).toBeVisible();
    await expect(page.getByTestId('meeting-registration-submit')).toHaveText(WAITLIST_SAVE_ANSWERS);
    await page.waitForTimeout(400);
    await shot(page, 'change-answers-375');
    const { data: before } = await supabaseAdmin.from('event_waitlist').select('joined_at').eq('event_id', roundtable.id).eq('profile_id', visitor.user.id).single();
    await form.getByLabel('Firing', { exact: true }).click();
    await page.getByTestId('meeting-registration-submit').click();
    await expect(page.getByTestId('waitlist-joined').filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => (await supabaseAdmin.from('event_waitlist').select('answers').eq('event_id', roundtable.id)
      .eq('profile_id', visitor.user.id).single()).data?.answers?.kinds).toEqual(['firing', 'hiring']);
    const { data: after } = await supabaseAdmin.from('event_waitlist').select('joined_at').eq('event_id', roundtable.id).eq('profile_id', visitor.user.id).single();
    expect(after?.joined_at, 'changing the answers keeps the place in line').toBe(before?.joined_at);
  });

  test('the host sees who waits, in order, with their answers and an Add button', async ({ page }) => {
    await setTestSession(page, host.email);
    await go(page, roundtable);
    const list = page.getByTestId('event-waitlist').filter({ visible: true }).first();
    await expect(list).toContainText('Vera', { timeout: 15_000 });
    await expect(list.getByTestId('waitlist-meeting-answers')).toBeVisible();
    await expect(list.getByTestId('event-waitlist-add')).toBeVisible();
    await atWidths(page, 'host-list', () => list);
  });

  test('a one-tap event with a limit: one tap joins the list', async ({ page }) => {
    await setTestSession(page, tapper.email);
    await go(page, oneTap);
    await expect(button(page)).toHaveText(WAITLIST_BUTTON);
    await button(page).click();
    const joined = page.getByTestId('waitlist-joined').filter({ visible: true }).first();
    await expect(joined).toContainText(WAITLIST_JOINED, { timeout: 15_000 });
    await expect(page.getByTestId('waitlist-change-answers')).toHaveCount(0); // nothing was asked, nothing to change
    await atWidths(page, 'one-tap-joined', () => joined);
    const { data } = await supabaseAdmin.from('event_waitlist').select('profile_id').eq('event_id', oneTap.id);
    expect(data).toEqual([{ profile_id: tapper.user.id }]);
  });

  test('a full hidden event (by link) and a full hike with questions: the waiting list on page load, before any tap', async ({ page }) => {
    const at = new Date(Date.now() + 9 * DAY);
    const hidden = await createTestEvent(host.user.id, at, { title: 'P1927 Hidden Night', durationMinutes: 90, location: 'Somewhere in town', isHidden: true });
    const hike = await createTestEvent(host.user.id, at, { title: 'P1927 Full Hike', durationMinutes: 180, location: 'Somewhere in the hills' });
    events.push(hidden, hike);
    // Seated before the hike asks its questions and before either has a limit (the seat check runs on insert only).
    await register(hidden, a, false);
    await register(hike, a, false);
    expect((await supabaseAdmin.from('events').update({ max_attendees: 1 }).eq('id', hidden.id)).error).toBeNull();
    expect((await supabaseAdmin.from('events').update({ series_slug: 'social-hike', hike_registration: 'all', max_attendees: 1 }).eq('id', hike.id)).error).toBeNull();
    await setTestSession(page, visitor.email);
    for (const [ev, name] of [[hidden, 'hidden-full'], [hike, 'hike-full']] as const) {
      await go(page, ev);
      await expect(button(page), `${name}: no tap needed to learn it is full`).toHaveText(WAITLIST_BUTTON, { timeout: 15_000 });
      await expect(page.getByText('Event Full')).toHaveCount(0);
      await atWidths(page, name, () => button(page));
    }
  });

  test('an event without a limit is unchanged: Reserve a seat, no waiting list', async ({ page }) => {
    await setTestSession(page, tapper.email);
    await go(page, open);
    await expect(button(page)).toHaveText('Reserve a seat');
    await expect(page.getByTestId('waitlist-joined')).toHaveCount(0);
  });

  test('sign-up return to a full one-tap event: "This event just filled up." and the waiting list, no toast', async ({ page }) => {
    // The sign-in step could not seat them (full) and they had not asked for the list: the page continues at ?action=rsvp.
    await setTestSession(page, b.email);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`/events/${oneTap.slug}?action=rsvp`);
    await expect(page.getByRole('heading', { name: oneTap.title })).toBeVisible({ timeout: 20_000 });
    const filled = page.getByTestId('just-filled').filter({ visible: true }).first();
    await expect(filled).toBeVisible({ timeout: 15_000 });
    await expect(button(page)).toHaveText(WAITLIST_BUTTON);
    await expect(page.getByText('Account created!')).toHaveCount(0);
    await expect(page).not.toHaveURL(/action=rsvp/);
    await atWidths(page, 'one-tap-signin-return-full', () => filled);
  });

  test('a place opens: the first in line is registered, and their page says so', async ({ page }) => {
    const { error } = await supabaseAdmin.from('event_rsvps').delete().eq('event_id', roundtable.id).eq('profile_id', b.user.id);
    expect(error).toBeNull();
    const { data: seat } = await supabaseAdmin.from('event_rsvps').select('id').eq('event_id', roundtable.id).eq('profile_id', visitor.user.id);
    expect(seat?.length, 'the first in line got the freed place').toBe(1);
    const { data: answers } = await supabaseAdmin.from('event_meeting_answers').select('hosting_frequency, meeting_kinds')
      .eq('event_id', roundtable.id).eq('profile_id', visitor.user.id).single();
    expect(answers).toEqual({ hosting_frequency: 'hs_weekly', meeting_kinds: ['firing', 'hiring'] });
    await setTestSession(page, visitor.email);
    await go(page, roundtable);
    const going = page.getByText("You're going!").filter({ visible: true }).first();
    await expect(going).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('waitlist-joined')).toHaveCount(0);
    await going.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, 160)); // clear of the bottom bar
    await page.waitForTimeout(250);
    await shot(page, 'promoted-375');
  });
});
