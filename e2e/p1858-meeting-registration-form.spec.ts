/**
 * P1858: the roundtable's registration form is three quick questions. Registers for real on TEST: the form as it opens fits one
 * phone screen, an own meeting is added by typing, "Never" registers without a meeting, and the host reads the answers.
 */
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createTestUser, deleteTestUser, setTestSession, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { supabaseAdmin } from './helpers/supabase-admin';

const SHOTS = process.env.P1858_SHOTS; // a folder: also save screenshots for a person to look at
const LONG = 'Renegotiating the partnership agreement with our supplier no';

/** A client with this person's own rights, as their browser has. */
async function signedIn(email: string) {
  const client = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  expect(error).toBeNull();
  return client;
}

test.describe('P1858: the meeting registration form', () => {
  // In order, on one event: the host's test reads what the two before it registered.
  test.describe.configure({ mode: 'serial' });
  let host: TestUser;
  let leader: TestUser;
  let never: TestUser;
  let event: TestEvent;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    host = await createTestUser({ name: 'P1858 Host' });
    leader = await createTestUser({ name: 'P1858 Leader' });
    never = await createTestUser({ name: 'P1858 Never' });
    event = await createTestEvent(host.user.id, new Date(Date.now() + 6 * 24 * 3600 * 1000), {
      title: 'P1858 Roundtable Test', isHidden: true, durationMinutes: 60, timezone: 'Europe/Paris',
      location: "Online: the video call in this event's chat",
    });
    const { error } = await supabaseAdmin.from('events')
      .update({ meeting_mode: 'online_cp', max_attendees: 20, asks_meeting_questions: true }).eq('id', event.id);
    expect(error).toBeNull();
  });

  test.afterAll(async () => {
    // Each registration logs an email, and that row blocks the event's delete (the helper only warns). The log row can land
    // after the last test, so both are tried until the event is gone.
    const eventGone = async () => {
      await supabaseAdmin.from('email_send_log').delete().eq('event_id', event.id);
      await deleteTestEvent(event.id);
      const { data, error } = await supabaseAdmin.from('events').select('id').eq('id', event.id);
      return error ? error.message : data.length;
    };
    try {
      if (event) await expect.poll(eventGone, { timeout: 15_000 }).toBe(0);
    } finally {
      for (const u of [host, leader, never]) if (u) await deleteTestUser(u.user.id);
    }
  });

  const form = (page: Page) => page.getByTestId('meeting-registration-questions');
  const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  const openForm = async (page: Page, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.goto(`/events/${event.slug}`);
    await expect(page.getByRole('heading', { name: event.title })).toBeVisible({ timeout: 15000 });
    await page.getByTestId('rsvp-button').filter({ visible: true }).click();
    await expect(form(page)).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(400); // the dialog's opening animation
  };
  const overflow = (page: Page) => form(page).evaluate((el) => ({ down: el.scrollHeight - el.clientHeight, side: el.scrollWidth - el.clientWidth }));
  const pick = (page: Page, text: string) => form(page).getByLabel(text, { exact: true }).click();

  test('signed out, the form fits a 375 x 667 phone without scrolling', async ({ page }) => {
    await page.context().clearCookies();
    await page.addInitScript(() => localStorage.clear()); // a saved sign-in on this machine must not answer for it
    await openForm(page, 375, 667);
    await expect(page.getByTestId('meeting-registration-submit')).toHaveText(/Continue/);
    await shot(page, '375-signed-out');
    expect(await overflow(page)).toEqual({ down: 0, side: 0 });
  });

  test('a person adds their own meeting and registers; the form fits a phone', async ({ page }) => {
    await setTestSession(page, leader.email);
    await openForm(page, 375, 667);
    await expect(page.getByTestId('meeting-linkedin')).toBeVisible();
    await shot(page, '375-open');
    expect(await overflow(page)).toEqual({ down: 0, side: 0 });

    await page.getByTestId('meeting-registration-submit').click();
    await expect(page.getByTestId('meeting-missing-frequency')).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, '375-errors');

    await pick(page, 'Weekly');
    for (const k of ['Hiring', 'Firing', 'Feedback', 'Strategy or priorities', 'Partnership', 'Budget']) await pick(page, k);
    await page.getByTestId('meeting-add-own').click();
    await expect(page.getByTestId('meeting-own-input')).toBeFocused();
    await page.keyboard.type('Board prep');
    await shot(page, '375-typing');
    await page.keyboard.press('Enter');
    await expect(form(page).getByText('Board prep')).toBeVisible();
    await expect(page.getByTestId('meeting-add-own')).toBeFocused();

    await page.getByTestId('meeting-add-own').click();
    await page.keyboard.press('Escape'); // closes the field, not the form
    await expect(page.getByTestId('meeting-own-input')).toHaveCount(0);
    await expect(form(page)).toBeVisible();

    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByTestId('meeting-add-own').click();
    await page.getByTestId('meeting-own-input').fill(LONG);
    await page.getByTestId('meeting-own-add').click();
    await expect(form(page).getByText(LONG)).toBeVisible();
    await shot(page, '320-filled');
    expect((await overflow(page)).side).toBe(0);
    await page.setViewportSize({ width: 375, height: 667 });

    await page.getByTestId('meeting-linkedin').fill('linkedin.com/in/p1858-probe');
    await shot(page, '375-filled');
    await page.getByTestId('meeting-registration-submit').click();
    await expect(page).toHaveURL(new RegExp(`/events/${event.slug}/confirm`), { timeout: 20000 });
    const { data } = await supabaseAdmin.from('event_meeting_answers').select('hosting_frequency, meeting_kinds, own_meetings')
      .eq('event_id', event.id).eq('profile_id', leader.user.id).single();
    expect(data).toEqual({ hosting_frequency: 'hs_weekly', meeting_kinds: ['budget', 'feedback', 'firing', 'hiring', 'partnership', 'strategy'], own_meetings: ['Board prep', LONG] });
  });

  test('the server refuses what the form would not send, and still takes an old page', async () => {
    const client = await signedIn(never.email);
    const call = (frequency: string, kinds: string[], own?: string[]) => client.rpc('register_with_meeting_answers', {
      p_slug: event.slug, p_linkedin: 'https://www.linkedin.com/in/p1858-old', p_frequency: frequency, p_kinds: kinds,
      ...(own ? { p_own_meetings: own } : {}),
    });
    const refused: Array<[string, string[], string[] | undefined, string]> = [
      ['weekly', ['hiring', 'firing', 'review', 'budget'], undefined, 'kinds'],
      ['hs_weekly', [], [], 'kinds'],
      ['hs_never', ['hiring'], [], 'kinds'],
      ['hs_weekly', [], ['x'.repeat(61)], 'kinds'],
      ['hs_weekly', [], [' '], 'kinds'],
      ['hs_weekly', [], ['a', 'b', 'c', 'd', 'e', 'f'], 'kinds'],
      ['sometimes', ['hiring'], [], 'frequency'],
    ];
    for (const [frequency, kinds, own, hint] of refused) {
      expect((await call(frequency, kinds, own)).error?.hint, `${frequency} ${kinds} ${own}`).toBe(hint);
    }
    // A page opened before the change: four arguments, an old answer.
    const old = await call('weekly', ['hiring', 'budget']);
    expect(old.error).toBeNull();
    expect(old.data).toBe('ok');
    // Another attendee reads only their own row, not the one the test above wrote.
    const { data } = await client.from('event_meeting_answers').select('profile_id').eq('event_id', event.id);
    expect(data).toEqual([{ profile_id: never.user.id }]);
    // The next test registers this person again, through the form.
    expect((await client.from('event_rsvps').delete().eq('event_id', event.id).eq('profile_id', never.user.id)).error).toBeNull();
    const { data: left } = await supabaseAdmin.from('event_meeting_answers').select('profile_id').eq('event_id', event.id).eq('profile_id', never.user.id);
    expect(left).toEqual([]);
  });

  test('Never hides the meetings and still gives a seat; LinkedIn on file is named, not asked', async ({ page }) => {
    const { error } = await supabaseAdmin.from('profiles').update({ linkedin_url: 'https://www.linkedin.com/in/p1858-never' }).eq('id', never.user.id);
    expect(error).toBeNull();
    await setTestSession(page, never.email);
    await openForm(page, 1280, 800);
    await shot(page, 'desktop-linkedin-on-file');
    await expect(page.getByTestId('meeting-linkedin')).toHaveCount(0);
    await expect(page.getByTestId('meeting-privacy-line')).toContainText('The host also sees the LinkedIn link on your profile.');
    await pick(page, 'Never');
    await expect(form(page).getByText('Which of your meetings are high-stakes?')).toHaveCount(0);
    await shot(page, 'desktop-never');
    await page.getByTestId('meeting-registration-submit').click();
    await expect(page).toHaveURL(new RegExp(`/events/${event.slug}/confirm`), { timeout: 20000 });
  });

  test('the host reads both answers', async ({ page }) => {
    await setTestSession(page, host.email);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/events/${event.slug}`);
    const lines = page.getByTestId('host-meeting-answers').filter({ visible: true });
    await expect(lines.filter({ hasText: 'High-stakes meetings weekly' })).toContainText('Board prep', { timeout: 20000 });
    await expect(lines.filter({ hasText: 'Never leads high-stakes meetings' })).toHaveCount(1);
    await lines.first().scrollIntoViewIfNeeded();
    await shot(page, 'desktop-host');
  });
});
